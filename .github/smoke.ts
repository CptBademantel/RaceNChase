// Checks that a running game serves its page and answers on the live connection.
// Run it with: node .github/smoke.ts http://localhost:3000
export {}; // Makes this a module, which may wait at the top level.

const address = process.argv[2] ?? 'http://localhost:3000';

const get = async (url: URL | string): Promise<string> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
};

const page = await get(address);
const files = [...page.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((match) => match[1]!);
if (!files.some((file) => file.endsWith('.js'))) throw new Error('The page has no script');
for (const file of files) await get(new URL(file, address));

const answer = await new Promise<{ type: string; tracks?: unknown[] }>((done, fail) => {
  const socket = new WebSocket(new URL('/ws', address.replace(/^http/, 'ws')));
  setTimeout(() => fail(new Error('No answer on the live connection')), 10_000).unref();
  socket.onerror = () => fail(new Error('The live connection could not be opened'));
  socket.onclose = () => fail(new Error('The live connection was closed'));
  socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', token: '0'.repeat(32) }));
  socket.onmessage = (event) => done(JSON.parse(String(event.data)));
});
if (answer.type !== 'welcome' || !answer.tracks?.length) throw new Error(`Unexpected answer: ${JSON.stringify(answer).slice(0, 200)}`);

console.log(`The page, ${files.length} files and the live connection with ${answer.tracks.length} tracks all work.`);
process.exit(0);
