import { parentPort } from 'node:worker_threads';
import type { AiLevel } from '../shared/protocol.ts';
import { replay, type Accel, type RaceConfig } from '../shared/rules/race.ts';
import { chooseMove } from './ai.ts';

export interface AiTask {
  readonly id: number;
  readonly config: RaceConfig;
  readonly moves: readonly Accel[];
  readonly level: AiLevel;
}

export interface AiAnswer {
  readonly id: number;
  readonly accel: Accel;
}

/** Runs the search on its own thread, so it never holds up the live connections. */
parentPort!.on('message', ({ id, config, moves, level }: AiTask) => {
  parentPort!.postMessage({ id, accel: chooseMove(replay(config, moves), level) } satisfies AiAnswer);
});
