import { ZONE_KINDS, type Zone, type ZoneKind } from '../shared/rules/track.ts';
import { arrowRow } from './arrows.ts';
import { el, svg } from './dom.ts';
import { path } from './shapes.ts';

export const ZONE_NAMES: Readonly<Record<ZoneKind, string>> = { oil: 'Oil', gravel: 'Gravel', turbo: 'Turbo' };

/** What a zone does to a car whose move ended in it, to follow its name. */
export const ZONE_EFFECTS: Readonly<Record<ZoneKind, string>> = {
  oil: 'keeps your speed and direction as they are',
  gravel: 'makes you brake down to speed 1',
  turbo: 'pushes you one square along the arrows',
};

/** One tile of the drawing on each kind of zone, two squares wide and high around its middle. */
const TILES: Readonly<Record<ZoneKind, string>> = {
  oil: 'M-.8-.35q.4-.4 .8 0t.8 0M-.8 .55q.4-.4 .8 0t.8 0',
  gravel: 'M-.6-.5h0M.4-.7h0M.7 .4h0M-.4 .5h0M.2-.1h0',
  turbo: 'M-.35-.65l.65 .65l-.65 .65',
};

let patterns = 0;

/** Draws zones in the order in which they count: where two overlap, the last one wins. */
export function drawZones(zones: readonly Zone[], attributes: Record<string, string> = {}): SVGElement {
  const group = svg('g', { class: 'zones', ...attributes });
  for (const zone of zones) {
    // Several tracks can be on one page, so each pattern needs its own id. It starts in the middle of its zone.
    const id = `zone-${patterns++}`;
    const middle = (key: 'x' | 'y'): number => (Math.min(...zone.area.map((p) => p[key])) + Math.max(...zone.area.map((p) => p[key]))) / 2;
    const { angle, count } = zone.kind === 'turbo' ? arrowRow(zone) : { angle: 0, count: 1 };
    // An even number of arrows has a gap in the middle, so that none is cut off at the ends.
    const x = count % 2 === 0 ? 0 : -1;
    const tile = { id, x, y: -1, width: 2, height: 2, viewBox: '-1 -1 2 2', patternUnits: 'userSpaceOnUse', patternTransform: `translate(${middle('x')} ${middle('y')}) rotate(${angle})` };
    const d = path(zone.area);
    group.append(
      svg('pattern', tile, svg('path', { d: TILES[zone.kind], class: `zone-mark ${zone.kind}` })),
      svg('path', { d, class: `zone ${zone.kind}` }),
      svg('path', { d, fill: `url(#${id})` }));
  }
  return group;
}

/** The kinds in words, for the facts about a race. */
export const zonesText = (kinds: readonly ZoneKind[]): string =>
  kinds.length === 0 ? 'No zones' : `Zones: ${kinds.map((k) => ZONE_NAMES[k].toLowerCase()).join(', ')}`;

/** The kinds of zones to switch on and off, as a row of cards. */
export function zoneChoices(chosen: readonly ZoneKind[], onChoose: (kinds: readonly ZoneKind[]) => void): HTMLElement {
  return el('div', { className: 'choices' }, ...ZONE_KINDS.map((kind) => {
    const input = el('input', { type: 'checkbox', name: 'zones', value: kind, checked: chosen.includes(kind) });
    input.onchange = () => {
      chosen = ZONE_KINDS.filter((k) => (k === kind ? input.checked : chosen.includes(k)));
      onChoose(chosen);
    };
    return el('label', { className: 'choice' }, input, el('span', {},
      el('b', { textContent: ZONE_NAMES[kind] }),
      el('span', { className: 'hint', textContent: ZONE_EFFECTS[kind] })));
  }));
}

const KEY = 'race-n-chase-zones';

/** The kinds of zones this browser last raced with. Everything is on until somebody changes that. */
export function savedZoneKinds(): readonly ZoneKind[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(saved)) return ZONE_KINDS.filter((k) => saved.includes(k));
  } catch {
    // Nothing usable saved yet.
  }
  return ZONE_KINDS;
}

/** Whether somebody has chosen zones in this browser. */
export const hasStoredZoneKinds = (): boolean => localStorage.getItem(KEY) !== null;

export const saveZoneKinds = (kinds: readonly ZoneKind[]): void => localStorage.setItem(KEY, JSON.stringify(kinds));
