import type { Point } from '../rules/geometry.ts';
import type { Track } from '../rules/track.ts';
import bigOval from './big-oval.json' with { type: 'json' };
import firstLoopFile from './first-loop.json' with { type: 'json' };
import twinHairpins from './twin-hairpins.json' with { type: 'json' };

/** Track files store points as [x, y] pairs to stay short and readable. */
interface TrackFile {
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

/** The tracks that come with the game, easiest first. */
export const builtInTracks: readonly Track[] = [parseTrack(bigOval), firstLoop, parseTrack(twinHairpins)];
