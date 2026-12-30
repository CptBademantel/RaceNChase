import type { Point } from '../rules/geometry.ts';
import type { Track, Zone } from '../rules/track.ts';
import baku from './baku.json' with { type: 'json' };
import bathurst from './bathurst.json' with { type: 'json' };
import bigOval from './big-oval.json' with { type: 'json' };
import cota from './cota.json' with { type: 'json' };
import daytona from './daytona.json' with { type: 'json' };
import firstLoopFile from './first-loop.json' with { type: 'json' };
import hockenheim from './hockenheim.json' with { type: 'json' };
import interlagos from './interlagos.json' with { type: 'json' };
import lagunaSeca from './laguna-seca.json' with { type: 'json' };
import leMans from './le-mans.json' with { type: 'json' };
import martinsville from './martinsville.json' with { type: 'json' };
import monaco from './monaco.json' with { type: 'json' };
import monza from './monza.json' with { type: 'json' };
import nordschleife from './nordschleife.json' with { type: 'json' };
import nurburgringGp from './nurburgring-gp.json' with { type: 'json' };
import redBullRing from './red-bull-ring.json' with { type: 'json' };
import silverstone from './silverstone.json' with { type: 'json' };
import singapore from './singapore.json' with { type: 'json' };
import spa from './spa.json' with { type: 'json' };
import twinHairpins from './twin-hairpins.json' with { type: 'json' };

/** Track files store points as [x, y] pairs to stay short and readable. */
export interface TrackFile {
  id: string;
  name: string;
  width: number;
  height: number;
  outer: number[][];
  inner: number[][];
  line: number[][];
  forward: number[];
  starts: number[][];
  zones?: ZoneFile[];
}

interface ZoneFile {
  kind: string;
  area: number[][];
  push?: number[];
}

function toPoint(pair: number[]): Point {
  const [x, y] = pair;
  if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error('Track points must be pairs of whole numbers');
  return { x: x!, y: y! };
}

function parseZone({ kind, area: corners, push }: ZoneFile): Zone {
  const area = corners.map(toPoint);
  if (kind === 'turbo' && push) return { kind, area, push: toPoint(push) };
  if (kind === 'oil' || kind === 'gravel') return { kind, area };
  throw new Error(`Unknown zone: ${kind}`);
}

export function parseTrack(file: TrackFile): Track {
  const [from, to] = file.line.map(toPoint);
  if (!from || !to) throw new Error('The start line needs two ends');
  return {
    id: file.id,
    name: file.name,
    width: file.width,
    height: file.height,
    outer: file.outer.map(toPoint),
    inner: file.inner.map(toPoint),
    line: [from, to],
    forward: toPoint(file.forward),
    starts: file.starts.map(toPoint),
    ...(file.zones && { zones: file.zones.map(parseZone) }),
  };
}

export const firstLoop = parseTrack(firstLoopFile);

export function toTrackFile(track: Track): TrackFile {
  const pair = (p: Point): number[] => [p.x, p.y];
  const { id, name, width, height, outer, inner, line, forward, starts, zones } = track;
  return {
    id, name, width, height,
    outer: outer.map(pair), inner: inner.map(pair), line: line.map(pair), forward: pair(forward), starts: starts.map(pair),
    ...(zones && { zones: zones.map((z) => ({ kind: z.kind, area: z.area.map(pair), ...(z.kind === 'turbo' && { push: pair(z.push) }) })) }),
  };
}

/** The tracks that come with the game: the original three, then two ovals and the road circuits, shorter laps first. */
export const builtInTracks: readonly Track[] = [
  parseTrack(bigOval), firstLoop, parseTrack(twinHairpins),
  ...[
    martinsville, daytona, monaco, monza, silverstone, bathurst, lagunaSeca, leMans, spa,
    nurburgringGp, hockenheim, redBullRing, baku, cota, interlagos, nordschleife, singapore,
  ].map(parseTrack),
];
