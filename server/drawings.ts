import { Worker } from 'node:worker_threads';
import type { TrackDraft } from '../shared/rules/draft.ts';
import type { Track } from '../shared/rules/track.ts';
import type { DrawingAnswer, DrawingTask } from './drawing-worker.ts';
import { UserError } from './errors.ts';

/** Drawings that can wait for their check at once. */
const MAX_WAITING = 10;

interface Waiting {
  readonly token: string;
  readonly resolve: (track: Track) => void;
  readonly reject: (error: Error) => void;
}

/** Has drawings checked on a thread of their own, one at a time and at most one for each account or device. */
export class Drawings {
  readonly #waiting = new Map<number, Waiting>();
  #worker: Worker | null = null;
  #nextId = 0;

  /** The finished track, or an error that says what is wrong with the drawing. */
  check(token: string, trackId: string, draft: TrackDraft): Promise<Track> {
    const waiting = [...this.#waiting.values()];
    if (waiting.some((other) => other.token === token)) throw new UserError('Your last drawing is still being checked. Try again in a moment.');
    if (waiting.length >= MAX_WAITING) throw new UserError('Too many drawings are being checked. Try again in a moment.');
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { token, resolve, reject });
      this.#worker ??= this.#startWorker();
      this.#worker.postMessage({ id, trackId, draft } satisfies DrawingTask);
    });
  }

  async close(): Promise<void> {
    const worker = this.#worker;
    // Whoever still waits is gone by now, so there is nobody to tell.
    this.#worker = null;
    this.#waiting.clear();
    await worker?.terminate();
  }

  #startWorker(): Worker {
    const worker = new Worker(new URL('./drawing-worker.ts', import.meta.url));
    worker.on('message', ({ id, result }: DrawingAnswer) => {
      const waiting = this.#waiting.get(id);
      this.#waiting.delete(id);
      if ('problem' in result) waiting?.reject(new UserError(result.problem));
      else waiting?.resolve(result.track);
    });
    const stop = (error: Error): void => {
      if (this.#worker !== worker) return;
      this.#worker = null;
      for (const { reject } of this.#waiting.values()) reject(error);
      this.#waiting.clear();
    };
    worker.on('error', stop);
    worker.on('exit', () => stop(new Error('The thread that checks drawings stopped')));
    return worker;
  }
}
