import type { Point } from '../rules/geometry.ts';
import type { Track } from '../rules/track.ts';
import bathurst from './bathurst.json' with { type: 'json' };
import bigOval from './big-oval.json' with { type: 'json' };
import daytona from './daytona.json' with { type: 'json' };
import firstLoopFile from './first-loop.json' with { type: 'json' };
import leMans from './le-mans.json' with { type: 'json' };
import martinsville from './martinsville.json' with { type: 'json' };
import monaco from './monaco.json' with { type: 'json' };
import monza from './monza.json' with { type: 'json' };
import nordschleife from './nordschleife.json' with { type: 'json' };
import silverstone from './silverstone.json' with { type: 'json' };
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
}

function toPoint(pair: number[]): Point {
  const [x, y] = pair;
  if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error('Track points must be pairs of whole numbers');
  return { x: x!, y: y! };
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
  };
}

export const firstLoop = parseTrack(firstLoopFile);

export function toTrackFile(track: Track): TrackFile {
  const pair = (p: Point): number[] => [p.x, p.y];
  const { id, name, width, height, outer, inner, line, forward, starts } = track;
  return {
    id, name, width, height,
    outer: outer.map(pair), inner: inner.map(pair), line: line.map(pair), forward: pair(forward), starts: starts.map(pair),
  };
}

/** The tracks that come with the game: the original three, then two ovals and the road circuits, shorter laps first. */
export const builtInTracks: readonly Track[] = [
  parseTrack(bigOval), firstLoop, parseTrack(twinHairpins),
  ...[martinsville, daytona, monaco, monza, silverstone, bathurst, leMans, spa, nordschleife].map(parseTrack),
];
