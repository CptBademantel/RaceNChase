import type { Point } from '../shared/rules/geometry.ts';
import type { Zone } from '../shared/rules/track.ts';

/** Arrows may turn this far, in degrees, to run along their zone. Any further and they would seem to push another way. */
const MOST_TURN = 22.5;

/** How to lay the arrows into a turbo zone: along its sides, as many as fit from end to end. */
export function arrowRow({ area, push }: Extract<Zone, { kind: 'turbo' }>): { angle: number; count: number } {
  const row = { x: 0, y: 0 };
  area.forEach((from, i) => {
    const to = area[(i + 1) % area.length]!;
    const side = { x: to.x - from.x, y: to.y - from.y };
    const along = side.x * push.x + side.y * push.y;
    // Only sides that run more or less with the push, in either direction.
    if (2 * along ** 2 <= (side.x ** 2 + side.y ** 2) * (push.x ** 2 + push.y ** 2)) return;
    row.x += Math.sign(along) * side.x;
    row.y += Math.sign(along) * side.y;
  });
  const degrees = (p: Point): number => (Math.atan2(p.y, p.x) * 180) / Math.PI;
  const length = Math.hypot(row.x, row.y) / 2;
  const turn = length === 0 ? 0 : ((degrees(row) - degrees(push) + 540) % 360) - 180;
  return { angle: degrees(push) + Math.max(-MOST_TURN, Math.min(MOST_TURN, turn)), count: Math.max(1, Math.floor((length + 1) / 2)) };
}
