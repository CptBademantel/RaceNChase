import { isOnSegment, isOnWall, leavesTrackAt, locate, polygonEdges, samePoint, segmentsTouch, type Point, type Polygon } from './geometry.ts';
import { MAX_PLAYERS, MIN_PLAYERS } from './race.ts';
import { canGetStuck, pointIndex, stepsToLine } from './route.ts';
import { withZones, ZONE_KINDS, type Track, type Zone } from './track.ts';

/** A track as somebody draws it. The starting points follow from the line. */
export type TrackDraft = Pick<Track, 'name' | 'width' | 'height' | 'outer' | 'inner' | 'line' | 'forward' | 'zones'>;

/** The AI looks at the whole track, so the paper stops at a size where it still gets going within a few seconds. */
export const TRACK_LIMITS = {
  name: 24,
  minSize: 10,
  maxWidth: 120,
  maxHeight: 80,
  corners: 120,
  zones: 40,
  zoneCorners: 24,
} as const;

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/** The shortest whole step at a right angle to the line, which is one of the two race directions. */
export function acrossLine([s, e]: readonly [Point, Point]): Point {
  const size = gcd(e.x - s.x, e.y - s.y) || 1;
  // Adding 0 turns -0 into 0, which would otherwise not survive being saved.
  return { x: (e.y - s.y) / size + 0, y: (s.x - e.x) / size + 0 };
}

/** The starting points: the grid points on the line between the walls, the middle ones if there are too many. */
export function startsOn([s, e]: readonly [Point, Point]): Point[] {
  const count = gcd(e.x - s.x, e.y - s.y);
  const points = Array.from({ length: Math.max(count - 1, 0) }, (_, i) => ({
    x: s.x + ((e.x - s.x) / count) * (i + 1),
    y: s.y + ((e.y - s.y) / count) * (i + 1),
  }));
  const skip = Math.max(0, Math.floor((points.length - MAX_PLAYERS) / 2));
  return points.slice(skip, skip + MAX_PLAYERS);
}

export const wallProblem = (label: string, wall: Polygon): string | null => outlineProblem(`${label} wall`, wall, TRACK_LIMITS.corners);

export function zoneProblem({ kind, area, ...rest }: Zone): string | null {
  const push = 'push' in rest ? rest.push : null;
  if (!ZONE_KINDS.includes(kind) || (kind === 'turbo') !== (push !== null)) return 'One of the zones is of an unknown kind.';
  if (push && (![-1, 0, 1].includes(push.x) || ![-1, 0, 1].includes(push.y) || (push.x === 0 && push.y === 0))) return 'A turbo must push one square in one of eight directions.';
  return outlineProblem(`${kind} zone`, area, TRACK_LIMITS.zoneCorners);
}

function outlineProblem(label: string, outline: Polygon, most: number): string | null {
  if (outline.length < 3) return `The ${label} needs at least 3 corners.`;
  if (outline.length > most) return `The ${label} can have at most ${most} corners.`;
  const edges = polygonEdges(outline);
  if (edges.some(([a, b]) => samePoint(a, b))) return `The ${label} has two corners on the same point.`;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const [a, b] = edges[i]!;
      const [c, d] = edges[j]!;
      // Neighbouring edges share a corner. They only clash when one folds back over the other.
      const clash =
        j === i + 1 ? isOnSegment(d, a, b) || isOnSegment(a, c, d)
        : i === 0 && j === edges.length - 1 ? isOnSegment(c, a, b) || isOnSegment(b, c, d)
        : segmentsTouch(a, b, c, d);
      if (clash) return `The ${label} crosses or touches itself.`;
    }
  }
  return null;
}

export function lineProblem(line: readonly [Point, Point], outer: Polygon, inner: Polygon): string | null {
  const [s, e] = line;
  const joins = (isOnWall(s, outer) && isOnWall(e, inner)) || (isOnWall(s, inner) && isOnWall(e, outer));
  if (!joins) return 'The start line must run from the outer wall to the inner wall.';
  const corners = [...outer, ...inner].filter((p) => !samePoint(p, s) && !samePoint(p, e));
  if (leavesTrackAt(s, e, outer, inner) !== null || corners.some((p) => isOnSegment(p, s, e))) {
    return 'The start line must not touch a wall on its way.';
  }
  if (startsOn(line).length < MIN_PLAYERS) return `The start line needs room for at least ${MIN_PLAYERS} cars. Put it at a wider spot, straight or at 45 degrees.`;
  return null;
}

/** The first thing that keeps a draft from being a track, apart from the route. Null when all is well. */
export function shapeProblem(draft: TrackDraft): string | null {
  const { name, width, height, outer, inner, line, forward, zones = [] } = draft;
  const { minSize, maxWidth, maxHeight } = TRACK_LIMITS;
  if (!name.trim()) return 'Give the track a name.';
  if (name.trim().length > TRACK_LIMITS.name) return `The name can have at most ${TRACK_LIMITS.name} characters.`;
  if (![width, height].every(Number.isInteger) || width < minSize || height < minSize || width > maxWidth || height > maxHeight) {
    return `The paper can be ${minSize} to ${maxWidth} squares wide and ${minSize} to ${maxHeight} squares high.`;
  }
  const onPaper = (p: Point): boolean => Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height;
  if (![...outer, ...inner, ...line].every(onPaper)) return 'Part of the track lies outside the paper.';
  const wall = wallProblem('outer', outer) ?? wallProblem('inner', inner);
  if (wall) return wall;
  const wallsTouch = polygonEdges(outer).some(([a, b]) => polygonEdges(inner).some(([c, d]) => segmentsTouch(a, b, c, d)));
  if (wallsTouch) return 'The two walls cross or touch each other.';
  if (locate(inner[0]!.x, inner[0]!.y, 1, outer) !== 'inside') return 'The inner wall must lie inside the outer wall.';
  const start = lineProblem(line, outer, inner);
  if (start) return start;
  const across = acrossLine(line);
  if (!samePoint(forward, across) && !samePoint(forward, { x: -across.x + 0, y: -across.y + 0 })) return 'The race must cross the start line at a right angle.';
  if (zones.length > TRACK_LIMITS.zones) return `A track can have at most ${TRACK_LIMITS.zones} zones.`;
  if (!zones.every((z) => z.area.every(onPaper))) return 'Part of a zone lies outside the paper.';
  return zones.map(zoneProblem).find((problem) => problem !== null) ?? null;
}

/** Whether zones can trap a car, also when a race leaves out one kind of them. */
function trapsCars(track: Track, steps: readonly number[]): boolean {
  const kinds = new Set(track.zones?.map((z) => z.kind));
  // Gravel only slows cars down, so it traps nobody.
  if (!kinds.has('oil') && !kinds.has('turbo')) return false;
  const known = new Map<number, boolean>();
  const both = kinds.has('oil') && kinds.has('turbo');
  return canGetStuck(track, steps, known) || (both && (['oil', 'turbo'] as const).some((kind) => canGetStuck(withZones(track, ['gravel', kind]), steps, known)));
}

/** Turns a draft into a track that can be raced, or says what is wrong with it. */
export function finishDraft(draft: TrackDraft, id: string): { track: Track } | { problem: string } {
  const problem = shapeProblem(draft);
  if (problem) return { problem };
  const { width, height, outer, inner, line, forward, zones = [] } = draft;
  const track: Track = { id, name: draft.name.trim(), width, height, outer, inner, line, forward, starts: startsOn(line), ...(zones.length > 0 && { zones }) };
  const steps = stepsToLine(track);
  if (track.starts.some((p) => steps[pointIndex(track, p)] === Infinity)) {
    return { problem: 'No car can get around this track. Widen the narrow spots.' };
  }
  if (trapsCars(track, steps)) return { problem: 'A car could get stuck in the oil or turbo zones. Make them smaller or turn an arrow.' };
  return { track };
}
