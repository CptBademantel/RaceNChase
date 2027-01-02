import { setTimeout as wait } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import type { Accel } from '../shared/rules/race.ts';
import type { AiAnswer, AiTask } from './ai-worker.ts';
import type { Races } from './races.ts';
import { aiAhead, aiTurn, type AiAhead, type AiTurn } from './races/ai.ts';
import type { RaceRecord } from './store.ts';

/** Runs work when everything before it is done, so nothing else touches the races meanwhile. */
export type InTurn = (work: () => Promise<void>) => Promise<void>;

/** Plays the AI cars: whenever one of them is up, works out its move and makes it. */
export class AiDriver {
  readonly #races: Races;
  /** The pause before an AI move, in milliseconds, so people can follow what happens. */
  readonly #pause: number;
  readonly #onMove: (race: RaceRecord) => Promise<void>;
  readonly #inTurn: InTurn;
  /** The position being thought about in each race. */
  readonly #thinking = new Map<string, string>();
  readonly #answers = new Map<number, { resolve: (accel: Accel) => void; reject: (error: Error) => void }>();
  #worker: Worker | null = null;
  #nextId = 0;
  #closed = false;

  constructor(races: Races, pause: number, onMove: (race: RaceRecord) => Promise<void>, inTurn: InTurn) {
    this.#races = races;
    this.#pause = pause;
    this.#onMove = onMove;
    this.#inTurn = inTurn;
  }

  /** Call after every change to a race. Makes the move when an AI car is up, and otherwise gets ready for it. */
  wake(race: RaceRecord): void {
    const turn = aiTurn(race);
    const position = turn && JSON.stringify(turn.moves);
    if (!turn || !position) {
      this.#thinking.delete(race.code);
      // Starting in the lobby hides how long a big track takes.
      this.prepare(aiAhead(race), race.code);
      return;
    }
    if (this.#thinking.get(race.code) === position) return;
    this.#thinking.set(race.code, position);
    void this.#play(race.code, turn, position);
  }

  /** Gets ready for races that may come up soon. Costs next to nothing when that has already been done. With a `code` it is for that race, and what is left to do for its settings before is dropped. */
  prepare(races: readonly AiAhead[], code = ''): void {
    for (const ahead of races) this.#send({ id: null, race: code, moves: [], ...ahead });
  }

  async close(): Promise<void> {
    this.#closed = true;
    await this.#worker?.terminate();
  }

  async #play(code: string, turn: AiTurn, position: string): Promise<void> {
    try {
      const [accel] = await Promise.all([this.#ask(code, turn), wait(turn.withPeople ? this.#pause : 0)]);
      await this.#inTurn(async () => {
        // An undo or a rematch in the meantime makes this answer worthless.
        if (this.#closed || this.#thinking.get(code) !== position) return;
        this.#thinking.delete(code);
        await this.#onMove(await this.#races.playAi(code, turn.moves.length, accel));
      });
    } catch (error) {
      if (this.#closed) return;
      // Opening the race again gives the AI another try.
      if (this.#thinking.get(code) === position) this.#thinking.delete(code);
      console.error(`The AI could not move in race ${code}:`, error);
    }
  }

  #ask(race: string, turn: AiTurn): Promise<Accel> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#answers.set(id, { resolve, reject });
      this.#send({ id, race, ...turn });
    });
  }

  #send(task: AiTask): void {
    this.#worker ??= this.#startWorker();
    this.#worker.postMessage(task);
  }

  #startWorker(): Worker {
    const worker = new Worker(new URL('./ai-worker.ts', import.meta.url));
    worker.on('message', ({ id, accel }: AiAnswer) => {
      this.#answers.get(id)?.resolve(accel);
      this.#answers.delete(id);
    });
    const stop = (error: Error): void => {
      if (this.#worker === worker) this.#worker = null;
      for (const { reject } of this.#answers.values()) reject(error);
      this.#answers.clear();
    };
    worker.on('error', stop);
    worker.on('exit', () => stop(new Error('The AI thread stopped')));
    return worker;
  }
}
