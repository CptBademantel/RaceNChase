import { parentPort } from 'node:worker_threads';
import type { AiLevel } from '../shared/protocol.ts';
import type { Accel, RaceConfig } from '../shared/rules/race.ts';
import { RaceReplays } from '../shared/rules/replay.ts';
import { chooseMove, prepare } from './ai.ts';

/** Asks for a move, or without an id only to get ready for a race that has this level in it. */
export interface AiTask {
  readonly id: number | null;
  /** The code of the race. Empty when there is no move to make. */
  readonly race: string;
  readonly config: RaceConfig;
  readonly moves: readonly Accel[];
  /** The car that is meant. When there is a move to make, the one that is up. */
  readonly player: number;
  readonly level: AiLevel;
}

export interface AiAnswer {
  readonly id: number;
  readonly accel: Accel;
}

/** The shortest time to get ready for one race before another one may need a move, in milliseconds. */
const SLICE = 20;

/** Moves to make, and races to get ready for before anybody waits for them. */
const moves: AiTask[] = [];
const ahead: AiTask[] = [];
const replays = new RaceReplays();
let busy = false;
let isAheadNext = false;
/** How long the last move took to work out, in milliseconds. */
let lastMove = 0;

/**
 * Does one piece of work. Getting ready for a big track takes seconds, so the
 * races take turns and a move never waits until another race's track is done.
 * While there are always moves to make, as in races between AI cars, getting
 * ready takes as long a turn as a move. Otherwise it would hardly get on.
 */
function next(): void {
  const isAhead = ahead.length > 0 && (moves.length === 0 || isAheadNext);
  const tasks = isAhead ? ahead : moves;
  const task = tasks.shift();
  busy = task !== undefined;
  if (!task) return;
  if (isAhead) isAheadNext = false;
  const time = moves.length === 0 ? SLICE : Math.max(SLICE, lastMove);
  if (!prepare(task.config, task.player, task.level, time)) tasks.push(task);
  else if (task.id !== null) {
    const start = performance.now();
    parentPort!.postMessage({ id: task.id, accel: chooseMove(replays.of(task.race, task.config, task.moves).state, task.level) } satisfies AiAnswer);
    lastMove = performance.now() - start;
    isAheadNext = true;
  }
  setImmediate(next);
}

/** Runs the search on its own thread, so it never holds up the live connections. */
parentPort!.on('message', (task: AiTask) => {
  (task.id === null ? ahead : moves).push(task);
  if (!busy) {
    busy = true;
    setImmediate(next);
  }
});
