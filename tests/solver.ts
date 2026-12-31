import { leavesTrackAt, samePoint, type Point } from '../shared/rules/geometry.ts';
import { crashPenalty, speedOf, type Accel, type Traits } from '../shared/rules/race.ts';
import { steer } from '../shared/rules/steering.ts';
import { lineCrossing, type Track } from '../shared/rules/track.ts';

interface Node {
  pos: Point;
  vel: Point;
  laps: number;
  parent: Node | null;
  accel: Accel;
}

/**
 * Finds the fewest turns one car alone needs for a race, and the choices that
 * get it there. With `allowCrashes` it may also crash on purpose.
 */
export function solve(track: Track, start: Point, laps: number, allowCrashes = false, traits?: Traits): { turns: number; moves: Accel[] } {
  const point = (p: Point): number => p.y * (track.width + 1) + p.x;
  /** Far-off targets get a wide margin, so two different moves never share a number. */
  const exits = new Map<number, boolean>();
  const crashes = (a: Point, b: Point): boolean => {
    const key = (point(a) * 1024 + b.x - a.x + 512) * 1024 + b.y - a.y + 512;
    let result = exits.get(key);
    if (result === undefined) exits.set(key, (result = leavesTrackAt(a, b, track.outer, track.inner) !== null));
    return result;
  };
  const zero = { x: 0, y: 0 };
  const buckets: Node[][] = [[{ pos: start, vel: zero, laps: 0, parent: null, accel: zero }]];
  const seen = new Set<number>();
  for (let turns = 0; turns < buckets.length; turns++) {
    for (const node of buckets[turns] ?? []) {
      if (node.laps >= laps) {
        const moves: Accel[] = [];
        for (let n: Node = node; n.parent; n = n.parent) moves.unshift(n.accel);
        return { turns, moves };
      }
      const key = ((point(node.pos) * 128 + node.vel.x + 64) * 128 + node.vel.y + 64) * 16 + node.laps;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const { accel, vel } of steer(track, node.pos, node.vel, traits)) {
        const pos = { x: node.pos.x + vel.x, y: node.pos.y + vel.y };
        const crash = crashes(node.pos, pos);
        if (crash && !allowCrashes) continue;
        const next: Node = crash
          ? { pos: node.pos, vel: zero, laps: node.laps, parent: node, accel }
          : { pos, vel, laps: node.laps + lineCrossing(track, node.pos, pos), parent: node, accel };
        if (next.laps < 0 || (samePoint(next.pos, node.pos) && samePoint(node.vel, zero))) continue;
        (buckets[turns + 1 + (crash ? crashPenalty(speedOf(vel), traits) : 0)] ??= []).push(next);
      }
    }
  }
  throw new Error('No route to the finish');
}
