import { parentPort } from 'node:worker_threads';
import type { AiLevel } from '../shared/protocol.ts';
import { replay, type Accel, type RaceConfig } from '../shared/rules/race.ts';
import { chooseMove, prepare } from './ai.ts';

/** Asks for a move, or without an id only to get ready for a race that has this level in it. */
export interface AiTask {
  readonly id: number | null;
  readonly config: RaceConfig;
  readonly moves: readonly Accel[];
  readonly level: AiLevel;
}

export interface AiAnswer {
  readonly id: number;
  readonly accel: Accel;
}

/** How long to work ahead for one race before looking whether another one needs a move, in milliseconds. */
const SLICE = 20;

/** Moves to make, and races to get ready for. Somebody waits for the moves, so those always go first. */
const moves: AiTask[] = [];
const ahead: AiTask[] = [];
let busy = false;

/**
 * Does one piece of work. Getting ready for a big track takes a second or
 * more, so the races take turns and a move that is ready to be worked out
 * never waits for another race's track.
 */
function next(): void {
  const tasks = moves.length > 0 ? moves : ahead;
  const task = tasks.shift();
  busy = task !== undefined;
  if (!task) return;
  if (!prepare(task.config, task.level, SLICE)) tasks.push(task);
  else if (task.id !== null) parentPort!.postMessage({ id: task.id, accel: chooseMove(replay(task.config, task.moves), task.level) } satisfies AiAnswer);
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
