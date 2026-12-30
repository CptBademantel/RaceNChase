import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { TestDatabase } from './database.ts';

// Anyone on the internet can send these without logging in. An error that nobody
// catches would end the server for everyone, and Vitest fails when there is one.

const database = new TestDatabase();
let app: Awaited<ReturnType<typeof startApp>>;
let folder: string;
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'race-n-chase-'));
  // More than fits into the buffers on the way, so it cannot be sent in one go.
  writeFileSync(join(folder, 'big.js'), Buffer.alloc(20_000_000));
  app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: folder, inviteOnly: true });
});
afterAll(async () => {
  await app.close();
  await database.close();
  rmSync(folder, { recursive: true, force: true });
});

const upgrade = (path: string, key = 'dGhlIHNhbXBsZSBub25jZQ=='): string =>
  `GET ${path} HTTP/1.1\r\nHost: game\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`;

/** Sends exactly this and waits until the server has closed the connection. Returns what it answered. */
async function sendRaw(...parts: (string | Buffer)[]): Promise<string> {
  const socket = connect(app.port, '127.0.0.1');
  let answer = '';
  socket.on('data', (data) => (answer += data.toString('latin1')));
  // The server may hang up while something is still on its way.
  socket.on('error', () => {});
  const closed = once(socket, 'close');
  for (const part of parts) socket.write(part);
  await closed;
  return answer;
}

async function expectAlive(): Promise<void> {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws?from=test`);
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', token: '1'.repeat(32) }));
  const [data] = await once(socket, 'message');
  expect(JSON.parse(String(data)).type).toBe('locked');
  socket.close();
}

describe('the server goes on after', () => {
  it.each(['//', '///', '//:0', 'http://[', '//%', '/other', '/ws/', '*'])('a live connection to the address %s', async (path) => {
    expect(await sendRaw(upgrade(path))).toBe('');
    await expectAlive();
  });
  it.each(['//', 'http://[', '/%00', '/%zz'])('a page request for the address %s', async (path) => {
    expect(await sendRaw(`GET ${path} HTTP/1.1\r\nHost: game\r\nConnection: close\r\n\r\n`)).toContain('404');
    await expectAlive();
  });
  it('a live connection with a broken key', async () => {
    expect(await sendRaw(upgrade('/ws', 'x'))).toContain('400');
    await expectAlive();
  });
  it.each([
    ['without a mask', Buffer.from([0x81, 0x02, 0x7b, 0x7d])],
    ['of an unknown kind', Buffer.from([0x83, 0x80, 0, 0, 0, 0])],
    ['that is not text', Buffer.from([0x81, 0x82, 0, 0, 0, 0, 0xff, 0xff])],
    ['that says it is huge', Buffer.from([0x81, 0xff, 0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0])],
  ])('a live message %s', async (_, frame) => {
    expect(await sendRaw(upgrade('/ws'), frame)).toContain('101 Switching Protocols');
    await expectAlive();
  });
});

/** How often this process has the big file open. Only Linux tells, which is what the game runs on. */
const timesOpen = (): number => readdirSync('/proc/self/fd').filter((fd) => {
  try {
    return readlinkSync(`/proc/self/fd/${fd}`).endsWith('big.js');
  } catch {
    return false;
  }
}).length;

// There is a limit to open files, so leaving them open would stop the server in the end.
it.runIf(existsSync('/proc/self/fd'))('closes a file when the visitor hangs up in the middle of it', async () => {
  const socket = connect(app.port, '127.0.0.1');
  socket.write('GET /big.js HTTP/1.1\r\nHost: game\r\n\r\n');
  await once(socket, 'data');
  expect(timesOpen()).toBe(1);
  socket.destroy();
  await expect.poll(timesOpen).toBe(0);
});
