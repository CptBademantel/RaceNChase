import { playMove, startRace, type Accel, type RaceConfig, type RaceState } from './race.ts';

/** A race as it stands after its moves. */
export interface Replayed {
  readonly state: RaceState;
  /** Who made each move. Players miss turns, so this does not follow from the number of the move. */
  readonly movers: readonly number[];
}

/**
 * Works out where a race stands, like `replay`, but remembers the last answer. When only moves were added
 * since, it plays just those. A long race has almost two thousand, and it is asked for several times a turn.
 */
export class RaceReplay {
  #course = '';
  #moves: Accel[] = [];
  #movers: number[] = [];
  #state: RaceState | null = null;

  of(config: RaceConfig, moves: readonly Accel[]): Replayed {
    const course = JSON.stringify(config);
    const goesOn = this.#course === course && this.#moves.every((m, i) => m.x === moves[i]?.x && m.y === moves[i].y);
    if (!goesOn || !this.#state) {
      this.#state = startRace(config);
      this.#course = course;
      this.#moves = [];
      this.#movers = [];
    }
    for (const accel of moves.slice(this.#moves.length)) {
      const { current } = this.#state;
      this.#state = playMove(this.#state, accel);
      this.#moves.push(accel);
      this.#movers.push(current);
    }
    return { state: this.#state, movers: this.#movers };
  }
}

const RACES_KEPT = 200;

/** The same for many races at once, by their codes. It forgets the one that was not asked for the longest. */
export class RaceReplays {
  readonly #races = new Map<string, RaceReplay>();

  of(code: string, config: RaceConfig, moves: readonly Accel[]): Replayed {
    const race = this.#races.get(code) ?? new RaceReplay();
    this.#races.delete(code);
    this.#races.set(code, race);
    if (this.#races.size > RACES_KEPT) this.#races.delete(this.#races.keys().next().value!);
    return race.of(config, moves);
  }
}
