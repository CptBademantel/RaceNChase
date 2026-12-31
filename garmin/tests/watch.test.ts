import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../../server/app.ts';
import { TestDatabase } from '../../tests/database.ts';
import { signUp } from '../../tests/sign-up.ts';
import { solve } from '../../tests/solver.ts';
import { locate } from '../../shared/rules/geometry.ts';
import { builtInTracks, firstLoop } from '../../shared/tracks/index.ts';
import { watchTrack } from '../../server/garmin/view.ts';
import type { ClientMessage, RaceView, ServerMessage } from '../../shared/protocol.ts';
import { num, runtime, toMonkey } from './monkey-c.ts';
import { Watch } from './watch.ts';

const database = new TestDatabase();
afterAll(() => database.close());

let folder: string;
let app: Awaited<ReturnType<typeof startApp>>;
const watches: Watch[] = [];
const sockets: WebSocket[] = [];
const start = async (inviteOnly = false) => {
  app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: folder, aiPause: 0, inviteOnly });
};
beforeEach(async () => {
  await database.clear();
  folder = mkdtempSync(join(tmpdir(), 'garmin-app-'));
});
afterEach(async () => {
  for (const watch of watches.splice(0)) watch.close();
  for (const socket of sockets.splice(0)) socket.close();
  await app.close();
  rmSync(folder, { recursive: true, force: true });
});

const turnOn = (storage?: Map<string, unknown>): Watch => {
  const watch = new Watch({ server: `http://127.0.0.1:${app.port}/`, ...(storage && { storage }) });
  watches.push(watch);
  return watch;
};

async function browser(n: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  sockets.push(socket);
  let race: RaceView | null = null;
  const wake: (() => void)[] = [];
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as ServerMessage;
    if (message.type === 'race') race = message.race;
    wake.splice(0).forEach((w) => w());
  });
  await new Promise((done) => socket.once('open', done));
  const send = (message: ClientMessage) => socket.send(JSON.stringify(message));
  send({ type: 'hello', token: String(n).repeat(32) });
  return {
    send,
    async race(when: (r: RaceView) => boolean): Promise<RaceView> {
      while (!race || !when(race)) await new Promise<void>((done) => wake.push(done));
      return race;
    },
  };
}

/** Turns the pick to the point with this change of speed, with the buttons only. */
function pick(watch: Watch, x: number, y: number): void {
  for (let i = 0; i < 12; i++) {
    const [, , ax, ay] = watch.data.options[watch.picked];
    if (ax === x && ay === y) return;
    watch.press('down');
  }
  throw new Error(`Cannot pick ${x}, ${y}`);
}

describe('the watch app', () => {
  it('starts a race against an AI car and drives it to the finish with the buttons', async () => {
    await start();
    const watch = turnOn();
    await watch.sees('Playing as a guest');
    watch.press('enter');
    expect(watch.menu).toEqual(['New race', 'Log in']);
    watch.choose('New race');
    await watch.until(() => watch.menu.includes('First Loop'));
    watch.choose('First Loop');
    watch.choose('Easy AI');
    watch.choose('1');
    await watch.sees('Your turn');
    // The quickest way around when nobody is in the way.
    const { moves } = solve(firstLoop, firstLoop.starts[0]!, 1);
    for (const move of moves) {
      if (watch.data.status === 'over') break;
      await watch.until(() => watch.data.options.length > 0 || watch.data.status === 'over');
      if (watch.data.status === 'over') break;
      const option = watch.data.options.find((o: number[]) => o[2] === move.x && o[3] === move.y);
      expect(option?.[4]).toBe(0);
      pick(watch, move.x, move.y);
      const { turn } = watch.data;
      watch.press('enter');
      // A second press in a hurry must do nothing.
      watch.press('enter');
      await watch.until(() => watch.data.turn > turn);
    }
    await watch.sees('You win!');
    expect(watch.buzzes).toBeGreaterThan(5);
    watch.press('enter');
    expect(watch.menu).toEqual(['Rematch', 'Lobby', 'Whole track', 'Undo last move', 'All races']);
    watch.choose('Rematch');
    await watch.until(() => watch.data.status === 'racing');
  }, 30_000);

  it('races against a browser, with touches', async () => {
    await start();
    const ana = await browser(1);
    ana.send({ type: 'create', trackId: 'monaco', laps: 1, time: 'none', zones: ['oil'], names: ['Ana'] });
    const { code } = await ana.race(() => true);
    const watch = turnOn();
    await watch.sees('1 open race');
    watch.tap(130, 200);
    watch.choose('Monaco');
    await watch.sees(`Race ${code}`);
    watch.press('enter');
    watch.choose('Join');
    await ana.race((r) => r.seats.length === 2);
    await watch.sees('Waiting for the host');
    ana.send({ type: 'start' });
    ana.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    await watch.sees('Your turn');
    const other = watch.data.options.findIndex((o: number[], i: number) => i !== watch.picked && o[4] !== 2);
    watch.tap(...watch.placeOf(other));
    expect(watch.picked).toBe(other);
    const [, , x, y] = watch.data.options[other];
    watch.tap(...watch.placeOf(other));
    const race = await ana.race((r) => r.moves.length === 2);
    expect(race.moves[1]).toEqual({ x, y });
    // Everything of the race is still there after looking at the whole track.
    watch.press('menu');
    watch.choose('Whole track');
    expect(watch.crash).toBeNull();
    watch.press('menu');
    watch.choose('Give up');
    expect(watch.question).toBe('Give up?');
    watch.sayYes();
    await watch.sees('Ana wins');
    watch.press('back');
    await watch.sees('Playing as a guest');
  });

  it('logs in with a code, stays logged in, and logs out', async () => {
    await start(true);
    await signUp(database, 'Ana');
    const watch = turnOn();
    await watch.sees('Type this code');
    const ana = await browser(1);
    ana.send({ type: 'linkGarmin', code: watch.data.code });
    await watch.sees('Ana');
    watch.close();
    const again = turnOn(watch.storage);
    await again.sees('Ana');
    again.press('enter');
    again.choose('Log out');
    again.sayYes();
    await again.sees('Type this code');
    expect(again.storage.has('session')).toBe(false);
  });

  it('says that the phone is away, and goes on when it is back', async () => {
    await start();
    const watch = turnOn();
    watch.isAway = true;
    // The first question may already be on its way.
    watch.press('enter');
    await watch.until(() => watch.data !== null || watch.screen.words.includes('No phone in reach'));
    watch.isAway = false;
    await watch.sees('Playing as a guest');
    expect(watch.screen.words).not.toContain('No phone in reach');
  }, 15_000);
});

describe('a long track', () => {
  it('does not keep the watch busy for too long', async () => {
    await start();
    const watch = turnOn();
    await watch.sees('Playing as a guest');
    watch.press('enter');
    watch.choose('New race');
    await watch.until(() => watch.menu.length > 0);
    watch.choose('Nürburgring Nordschleife');
    watch.choose('Easy AI');
    watch.choose('1');
    await watch.sees('Your turn');
    watch.press('menu');
    watch.choose('Whole track');
    expect(watch.crash).toBeNull();
    // The Forerunner 245 and 255 stop an app after 120,000 instructions in one go, and most others after 240,000.
    // One step here is a handful of those.
    expect(watch.mostSteps).toBeLessThan(18_000);
  });
});

describe('the strips that a track is drawn with', () => {
  it('cover exactly what is between the walls, on every track', async () => {
    await start();
    const { Track } = turnOn().classes;
    for (const track of builtInTracks) {
      const drawn = runtime.create(Track, [toMonkey(watchTrack(track))]) as { strip: (y: number) => unknown[]; finish: () => void };
      drawn.finish();
      for (let y = 0; y < track.height; y++) {
        const walls = drawn.strip(y).map(num);
        expect(walls.length % 4).toBe(0);
        for (let x = 0; x < track.width; x++) {
          const middle = [x + 0.5, y + 0.5] as const;
          const isOn = locate(middle[0] * 2, middle[1] * 2, 2, track.outer) === 'inside' && locate(middle[0] * 2, middle[1] * 2, 2, track.inner) === 'outside';
          const isEdge = [track.outer, track.inner].some((wall) => locate(middle[0] * 2, middle[1] * 2, 2, wall) === 'edge');
          let crossed = 0;
          for (let i = 0; i < walls.length; i += 2) if ((walls[i]! + walls[i + 1]!) / 2 < middle[0]) crossed++;
          if (!isEdge) expect(crossed % 2 === 1, `${track.name} ${middle.join()}`).toBe(isOn);
        }
      }
    }
  });
});
