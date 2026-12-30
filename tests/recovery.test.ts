import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { Accounts } from '../server/accounts.ts';
import { startApp } from '../server/app.ts';
import { Store } from '../server/store.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
afterAll(() => database.close());

const PIN = '482915';
const NEW_PIN = '739164';
const device = (n: number): string => String(n).repeat(32);

let store: Store;
let accounts: Accounts;
let ana: number;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
  accounts = new Accounts(store);
  ana = (await accounts.register(device(1), 'Ana', PIN)).id;
});

describe('a link for a new PIN', () => {
  const use = (link: string) => accounts.usePinLink(device(9), link, '620481');

  it.each([
    ['the account becomes one of an admin', () => accounts.setAdmin('Ana', true)],
    ['the owner changes the PIN', () => accounts.changePin(device(1), ana, PIN, NEW_PIN)],
    ['the host resets the PIN', () => accounts.resetPin('Ana')],
    ['the account is blocked', () => accounts.block('Ana', true)],
  ])('stops working when %s', async (_, change) => {
    const { link } = await accounts.pinLink('Ana');
    await change();
    expect((await accounts.overview()).invites).toEqual([]);
    await expect(use(link)).rejects.toThrow('does not work any more');
    expect(await accounts.of(device(9))).toBeNull();
  });

  it('is refused for an admin even if it is still there', async () => {
    const { link } = await accounts.pinLink('Ana');
    await store.accounts.setAdmin(ana, true);
    await expect(use(link)).rejects.toThrow('Admins');
    expect((await accounts.overview()).invites).toHaveLength(1);
  });

  it('leaves the links of others alone', async () => {
    await accounts.register(device(2), 'Ben', PIN);
    const { link } = await accounts.pinLink('Ben');
    await accounts.resetPin('Ana');
    await accounts.usePinLink(device(9), link, NEW_PIN);
    expect((await accounts.of(device(9)))?.name).toBe('Ben');
  });
});

describe('what the host does while the server still checks a PIN', () => {
  /** Runs `change` right before the transaction at the end of `work`, as another program could. */
  async function during(change: () => Promise<unknown>, work: () => Promise<unknown>): Promise<void> {
    const together = store.together.bind(store);
    vi.spyOn(store, 'together').mockImplementationOnce(async (inside) => {
      await change();
      return together(inside);
    });
    await work();
  }
  // Another program has a connection and an object of its own.
  const host = async () => new Accounts(await Store.open(database));

  it('counts, so the old PIN neither logs in nor replaces the new one', async () => {
    let pin = '';
    const reset = async () => (pin = await (await host()).resetPin('Ana'));
    await expect(during(reset, () => accounts.logIn(device(2), 'Ana', PIN, null))).rejects.toThrow('just been changed');
    expect(await accounts.of(device(2))).toBeNull();
    const before = pin;
    await accounts.logIn(device(1), 'Ana', before, null);
    await expect(during(reset, () => accounts.changePin(device(1), ana, before, NEW_PIN))).rejects.toThrow('just been changed');
    await accounts.logIn(device(2), 'Ana', pin, null);
  });

  it('also stops a link that is being used', async () => {
    const { link } = await accounts.pinLink('Ana');
    await expect(during(async () => (await host()).setAdmin('Ana', true), () => accounts.usePinLink(device(9), link, NEW_PIN))).rejects.toThrow('does not work any more');
    const other = await accounts.register(device(3), 'Cy', PIN);
    const late = await accounts.pinLink('Cy');
    await expect(during(() => database.query('UPDATE invites SET expires_at = 1 WHERE account = $1', [other.id]), () => accounts.usePinLink(device(9), late.link, NEW_PIN))).rejects.toThrow('does not work any more');
  });
});

describe('a PIN reset by the host', () => {
  async function open(inviteOnly: boolean) {
    const app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', inviteOnly });
    const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    const seen: ServerMessage[] = [];
    socket.on('message', (data) => seen.push(JSON.parse(String(data))));
    await new Promise((done) => socket.once('open', done));
    const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
    send({ type: 'hello', token: device(1) });
    await vi.waitFor(() => expect(seen.findLast((m) => m.type === 'welcome')?.me?.name).toBe('Ana'));
    seen.length = 0;
    return { app, seen, send };
  }

  it('ends an open connection by itself', async () => {
    const { app, seen } = await open(true);
    await accounts.resetPin('Ana');
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ type: 'locked' }), { timeout: 4000 });
    await app.close();
  });

  it('refuses the very next action, also of an admin', async () => {
    await accounts.setAdmin('Ana', true);
    const { app, seen, send } = await open(true);
    await accounts.resetPin('Ana');
    send({ type: 'makeLink', note: 'x' });
    await vi.waitFor(() => expect(seen.slice(-2)).toEqual([{ type: 'locked' }, { type: 'error', message: 'You have been logged out.' }]), { timeout: 1000 });
    expect((await accounts.overview()).invites).toEqual([]);
    await app.close();
  });

  it('makes somebody a guest where guests may play, without doing what was meant for the account', async () => {
    const { app, seen, send } = await open(false);
    await accounts.resetPin('Ana');
    send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Ana'] });
    await vi.waitFor(() => expect(seen.findLast((m) => m.type === 'me')?.me).toBeNull());
    expect(await store.races.recent(9)).toEqual([]);
    await app.close();
  });
});
