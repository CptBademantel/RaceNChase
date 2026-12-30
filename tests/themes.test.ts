import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CAR_COLORS } from '../shared/protocol.ts';

const read = (file: string) => readFileSync(new URL(`../client/${file}`, import.meta.url), 'utf8');
/** The layout styles of every part of the game. */
const layout = readdirSync(new URL('../client/styles/', import.meta.url)).map((file) => read(`styles/${file}`)).join('\n');
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);

const blocks = read('themes.css').split(/^\}/m).filter((b) => b.includes('data-theme'));
const values = blocks.map((b) => ({ id: all(b, /data-theme='(\w+)'/g)[0], names: all(b, /(--[\w-]+):/g).sort() }));

it('has a style block for every theme in the menu', () => {
  expect(values.map((v) => v.id)).toEqual(all(read('theme.ts'), /id: '(\w+)'/g));
});

it('sets every value in every theme', () => {
  const used = all(layout, /var\((--[\w-]+)/g).filter((name) => name !== '--pen');
  const needed = [...new Set([...used, ...CAR_COLORS.map((c) => `--car-${c}`)])].sort();
  for (const { names } of values) expect(names).toEqual(needed);
});

it('keeps colors out of the layout styles', () => {
  expect(all(layout, /(#[0-9a-f]{3,8}\b(?=[;\s,)]))/gi)).toEqual([]);
});

it('has a moving background for every theme', () => {
  const scenes = new Set(all(read('scenes.css'), /\.scene\[data-theme='(\w+)'\] \{/g));
  expect([...scenes].sort()).toEqual(values.map((v) => v.id).sort());
});

it('moves backgrounds only in ways that need no redrawing', () => {
  const css = read('scenes.css');
  const keyframes = [...css.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})+)/g)].map((m) => m[1]!);
  expect(keyframes).toHaveLength(css.match(/@keyframes/g)!.length);
  expect(new Set(keyframes.flatMap((k) => all(k, /([\w-]+):/g)))).toEqual(new Set(['transform', 'opacity']));
});

/** Contrast between two colors as WCAG defines it, from 1 to 21. */
function contrast(a: string, b: string): number {
  const light = (color: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [dark, bright] = [light(a), light(b)].sort((x, y) => x - y) as [number, number];
  return (bright + 0.05) / (dark + 0.05);
}

const cars = CAR_COLORS.map((c) => `car-${c}`);
const READABLE: readonly (readonly [front: string, back: string, atLeast: number])[] = [
  ...['text', 'muted', 'link', 'danger'].map((c) => [c, 'panel', 4.5] as const),
  ['text', 'background', 4.5], ['muted', 'background', 4.5], ['text', 'off-track', 4.5], ['text', 'control', 4.5],
  ['danger', 'danger-soft', 4.5], ['on-primary', 'primary', 4.5], ['on-primary', 'primary-hover', 4.5], ['on-notice', 'notice', 4.5],
  ['wall', 'track', 3], ['wall', 'off-track', 3], ['cross', 'off-track', 3],
  ...cars.flatMap((c) => [[c, 'track', 4], ['on-car', c, 4.5], [c, 'panel', 3]] as const),
];

it.each(blocks.map((b, i) => [values[i]!.id, b] as const))('keeps text, walls and cars readable in %s', (_, block) => {
  const color = (name: string): string => all(block, new RegExp(`--${name}: (#[0-9a-f]{6});`, 'g'))[0]!;
  expect(READABLE.filter(([front, back, atLeast]) => !(contrast(color(front), color(back)) >= atLeast)).map((r) => r.join(' '))).toEqual([]);
});
