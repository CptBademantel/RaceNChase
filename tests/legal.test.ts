import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { startApp } from '../server/app.ts';
import { operatorFrom } from '../server/operator.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
const folder = mkdtempSync(join(tmpdir(), 'race-n-chase-'));
writeFileSync(join(folder, 'index.html'), '<body>The game</body>');
afterAll(async () => {
  rmSync(folder, { recursive: true });
  await database.close();
});

const SETTINGS = { OPERATOR_NAME: 'Erika <b>Muster</b>', OPERATOR_ADDRESS: 'Musterweg 1, 12345 Musterstadt', OPERATOR_EMAIL: 'erika@example.com', OPERATOR_HOSTER: 'Example Hosting' };

it('shows who runs the server, with links from the game', async () => {
  const app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: folder, operator: operatorFrom(SETTINGS) });
  const get = (path: string, method = 'GET') => fetch(`http://127.0.0.1:${app.port}${path}`, { method });
  for (const path of ['/imprint', '/privacy']) {
    const answer = await get(path);
    expect(answer.headers.get('x-robots-tag')).toBe('noindex');
    const text = await answer.text();
    expect(text).toContain('Erika &lt;b&gt;Muster&lt;/b&gt;<br>Musterweg 1<br>12345 Musterstadt');
    expect(text).toContain('erika@example.com');
    expect(text.includes('Example Hosting')).toBe(path === '/privacy');
  }
  expect(await (await get('/')).text()).toMatch(/The game<footer.*\/imprint.*\/privacy.*<\/body>/);
  expect((await get('/')).headers.get('x-robots-tag')).toBeNull();
  expect(await (await get('/', 'HEAD')).text()).toBe('');
  await app.close();
});

it('has no such pages where nobody is named', async () => {
  const app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: folder, inviteOnly: true });
  expect((await fetch(`http://127.0.0.1:${app.port}/`)).headers.get('x-robots-tag')).toBe('noindex');
  expect((await fetch(`http://127.0.0.1:${app.port}/imprint`)).status).toBe(404);
  expect(await (await fetch(`http://127.0.0.1:${app.port}/`)).text()).toBe('<body>The game</body>');
  await app.close();
});

it('takes the operator from the settings, all or nothing', () => {
  expect(operatorFrom({})).toBeNull();
  expect(operatorFrom({ OPERATOR_NAME: ' ', OPERATOR_HOSTER: 'X' })).toBeNull();
  expect(() => operatorFrom({ OPERATOR_NAME: 'Erika' })).toThrow('OPERATOR_ADDRESS and OPERATOR_EMAIL');
  expect(operatorFrom({ ...SETTINGS, OPERATOR_HOSTER: undefined })).toMatchObject({ address: ['Musterweg 1', '12345 Musterstadt'], hoster: null });
});
