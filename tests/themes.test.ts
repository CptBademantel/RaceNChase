import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CAR_COLORS } from '../shared/protocol.ts';

const read = (file: string) => readFileSync(new URL(`../client/${file}`, import.meta.url), 'utf8');
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);

const blocks = read('themes.css').split(/^\}/m).filter((b) => b.includes('data-theme'));
const values = blocks.map((b) => ({ id: all(b, /data-theme='(\w+)'/g)[0], names: all(b, /(--[\w-]+):/g).sort() }));

it('has a style block for every theme in the menu', () => {
  expect(values.map((v) => v.id)).toEqual(all(read('theme.ts'), /id: '(\w+)'/g));
});

it('sets every value in every theme', () => {
  const used = all(read('style.css'), /var\((--[\w-]+)/g).filter((name) => name !== '--pen');
  const needed = [...new Set([...used, ...CAR_COLORS.map((c) => `--car-${c}`)])].sort();
  for (const { names } of values) expect(names).toEqual(needed);
});

it('keeps colors out of the layout styles', () => {
  expect(all(read('style.css'), /(#[0-9a-f]{3,8}\b(?=[;\s,)]))/gi)).toEqual([]);
});
