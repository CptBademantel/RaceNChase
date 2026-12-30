import type { Point } from '../shared/rules/geometry.ts';
import { ZONE_KINDS, type Zone, type ZoneKind } from '../shared/rules/track.ts';
import { path } from './board.ts';
import { svg } from './dom.ts';

export const ZONE_NAMES: Readonly<Record<ZoneKind, string>> = { oil: 'Oil', gravel: 'Gravel', turbo: 'Turbo' };

/** What a zone does to a car whose move ended in it, to follow its name. */
export const ZONE_EFFECTS: Readonly<Record<ZoneKind, string>> = {
  oil: 'keeps your speed and direction as they are',
  gravel: 'makes you brake down to speed 1',
  turbo: 'pushes you one square along the arrows',
};

/** One tile of the drawing on each kind of zone. The tiles leave the grid points free. */
const TILES: Readonly<Record<ZoneKind, { readonly size: number; readonly mark: string }>> = {
  oil: { size: 4, mark: 'M.4 1.4q.8-.8 1.6 0t1.4 0M2.3 3.4q.6-.6 1.2 0' },
  gravel: { size: 2, mark: 'M.4 .5h0M1.4 .3h0M1.7 1.4h0M.6 1.5h0M1.2 .9h0' },
  turbo: { size: 2, mark: 'M.65 .35l.65 .65l-.65 .65' },
};

let patterns = 0;

/** Draws zones in the order in which they count: where two overlap, the last one wins. */
export function drawZones(zones: readonly Zone[], attributes: Record<string, string> = {}): SVGElement {
  const group = svg('g', { class: 'zones', ...attributes });
  // Several tracks can be on one page, so each pattern needs its own id.
  const made = new Map<string, string>();
  const patternFor = (kind: ZoneKind, push: Point): string => {
    const angle = (Math.atan2(push.y, push.x) * 180) / Math.PI;
    const key = `${kind}${angle}`;
    let id = made.get(key);
    if (!id) {
      made.set(key, (id = `zone-${patterns++}`));
      const { size, mark } = TILES[kind];
      group.append(svg('pattern', { id, width: size, height: size, patternUnits: 'userSpaceOnUse', patternTransform: `rotate(${angle})` },
        svg('path', { d: mark, class: `zone-mark ${kind}` })));
    }
    return id;
  };
  for (const zone of zones) {
    const id = patternFor(zone.kind, zone.kind === 'turbo' ? zone.push : { x: 1, y: 0 });
    const d = path(zone.area);
    group.append(svg('path', { d, class: `zone ${zone.kind}` }), svg('path', { d, fill: `url(#${id})` }));
  }
  return group;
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

export const saveZoneKinds = (kinds: readonly ZoneKind[]): void => localStorage.setItem(KEY, JSON.stringify(kinds));
