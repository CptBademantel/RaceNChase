import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AiAnswer, AiTask } from '../server/ai-worker.ts';
import { AI_LEVELS } from '../shared/protocol.ts';
import { builtInTracks, firstLoop } from '../shared/tracks/index.ts';

const nordschleife = builtInTracks.find((t) => t.id === 'nordschleife')!;

/** Only the answers and their order count, and a busy machine can take long to get them. */
const TIME_LIMIT = 60_000;

let worker: Worker;
beforeEach(() => void (worker = new Worker(new URL('../server/ai-worker.ts', import.meta.url))));
afterEach(() => worker.terminate());

const ask = (task: Omit<AiTask, 'moves' | 'race' | 'player'>): void => worker.postMessage({ ...task, race: `RACE${task.id}`, player: 0, moves: [] } satisfies AiTask);

/** The ids of the next answers, in the order they come in. */
const answers = (count: number): Promise<number[]> =>
  new Promise((done) => {
    const ids: number[] = [];
    worker.on('message', ({ id }: AiAnswer) => {
      if (ids.push(id) === count) done(ids);
    });
  });

it('gets ready for a race without an answer, and then makes its move', async () => {
  const config = { track: firstLoop, laps: 1, players: 2 };
  for (const level of AI_LEVELS) ask({ id: null, config, level });
  AI_LEVELS.forEach((level, id) => ask({ id, config, level }));
  expect((await answers(AI_LEVELS.length)).sort()).toEqual(AI_LEVELS.map((_, id) => id));
}, TIME_LIMIT);

it('answers a race on a small track while it still works on a big one', async () => {
  ask({ id: 1, config: { track: nordschleife, laps: 5, players: 2 }, level: 'hard' });
  ask({ id: 2, config: { track: firstLoop, laps: 1, players: 2 }, level: 'hard' });
  expect(await answers(2)).toEqual([2, 1]);
}, TIME_LIMIT);
