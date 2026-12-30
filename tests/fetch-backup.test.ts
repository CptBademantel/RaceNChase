import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '../deploy/fetch-backup.sh');

// Windows runs it in Git Bash, which is not on the path there.
describe.skipIf(process.platform === 'win32')('fetching a backup', () => {
  let home: string;
  let folder: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'fetch-'));
    folder = join(home, 'copies');
    // Stands in for the server: answers with the file whose name is in NAME.
    mkdirSync(join(home, 'bin'));
    writeFileSync(join(home, 'bin/ssh'), '#!/bin/sh\nprintf "%s 9 1\\nPGDMP%s" "$NAME" "$BODY"\n', { mode: 0o755 });
  });
  afterEach(() => rmSync(home, { recursive: true }));

  const fetch = (name: string, server = 'root@play.example.com', body = 'data') =>
    spawnSync('bash', [script, server, folder], { encoding: 'utf8', env: { ...process.env, PATH: `${join(home, 'bin')}:${process.env.PATH}`, NAME: name, BODY: body } });
  const day = (n: number, kind = 'daily'): string => `${kind}-2027-01-${String(n).padStart(2, '0')}-030000.dump`;
  const dumps = (server: string): string[] => readdirSync(join(folder, server)).filter((f) => f.endsWith('.dump')).sort();

  it('keeps the newest 14 of a server and never touches other files', () => {
    const own = join(folder, 'play.example.com');
    mkdirSync(own, { recursive: true });
    const others = [join(folder, 'finance.dump'), join(folder, day(1)), join(own, 'finance.dump'), join(own, 'daily-2020-01-01-000000.dump')];
    for (const file of others) writeFileSync(file, 'mine');
    for (let n = 1; n <= 17; n++) expect(fetch(day(n, n === 16 ? 'before-update' : 'daily')).status).toBe(0);
    for (const file of others) expect(readFileSync(file, 'utf8')).toBe('mine');
    const expected = Array.from({ length: 14 }, (_, i) => day(i + 4, i + 4 === 16 ? 'before-update' : 'daily'));
    expect(dumps('play.example.com')).toEqual([...expected, 'daily-2020-01-01-000000.dump', 'finance.dump'].sort());
    expect(readdirSync(own).filter((f) => f.startsWith('.'))).toEqual(['.fetched']);
  });

  it('keeps servers apart, also when their backups have the same name', () => {
    expect(fetch(day(1), 'root@one.example.com', 'one!').status).toBe(0);
    expect(fetch(day(1), 'ssh://root@two.example.com:2222', 'two!').status).toBe(0);
    expect(readFileSync(join(folder, 'one.example.com', day(1)), 'utf8')).toBe('PGDMPone!');
    expect(readFileSync(join(folder, 'two.example.com_2222', day(1)), 'utf8')).toBe('PGDMPtwo!');
  });

  it('can fetch the same backup again, but does not replace a file of somebody else', () => {
    for (const body of ['old!', 'new!']) expect(fetch(day(1), undefined, body).status).toBe(0);
    expect(dumps('play.example.com')).toEqual([day(1)]);
    expect(readFileSync(join(folder, 'play.example.com', day(1)), 'utf8')).toBe('PGDMPnew!');
    writeFileSync(join(folder, 'play.example.com', day(2)), 'mine');
    expect(fetch(day(2))).toMatchObject({ status: 1, stderr: expect.stringContaining('did not save') });
    expect(readFileSync(join(folder, 'play.example.com', day(2)), 'utf8')).toBe('mine');
  });

  it('refuses odd names and copies that are not whole', () => {
    for (const name of ['finance.dump', '../x-2027-01-01-030000.dump', 'daily-2027.dump']) expect(fetch(name).status).toBe(1);
    expect(fetch(day(1), undefined, 'cut').status).toBe(1);
    for (const server of ['..', 'root@', '-oProxyCommand=x']) expect(fetch(day(1), server).status).toBe(1);
    expect(existsSync(join(folder, 'play.example.com', day(1)))).toBe(false);
  });
});

it('copies of the database stay out of Git', () => {
  const files = ['backup.sql', 'server/backup.sql.gz', 'daily-2027-01-01-030000.dump', 'deploy/x.dump'];
  const { stdout } = spawnSync('git', ['check-ignore', '--no-index', ...files], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' });
  expect(stdout.trim().split('\n')).toEqual(files);
});
