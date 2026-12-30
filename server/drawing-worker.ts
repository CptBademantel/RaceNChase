import { parentPort } from 'node:worker_threads';
import { finishDraft, type TrackDraft } from '../shared/rules/draft.ts';

export interface DrawingTask {
  readonly id: number;
  readonly trackId: string;
  readonly draft: TrackDraft;
}

export interface DrawingAnswer {
  readonly id: number;
  /** What finishDraft says about the drawing. */
  readonly result: ReturnType<typeof finishDraft>;
}

/** Checks one drawing after the other. A big one takes seconds, and on this thread nobody has to wait for that. */
parentPort!.on('message', ({ id, trackId, draft }: DrawingTask) => {
  parentPort!.postMessage({ id, result: finishDraft(draft, trackId) } satisfies DrawingAnswer);
});
