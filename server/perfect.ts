import { isOnSegment, type Point } from '../shared/rules/geometry.ts';
import { ACCELS, crashPenalty, speedOf, type Accel, type RaceConfig, type RaceState } from '../shared/rules/race.ts';
import { lineCrossing, pastLine, type Track } from '../shared/rules/track.ts';
import { OpenGround } from './open-ground.ts';

/** Positions looked at per move. A count instead of a clock makes the same race always play out the same. */
const POSITIONS_PER_MOVE = 500_000;
/** Moves of the two cars in a duel, counted together, that are looked ahead at most. */
const DEEPEST = 16;

/**
 * Results are single numbers, so they can be compared directly: rounds first,
 * and among equal rounds the car farthest past the line is better (lower).
 */
const ROUND = 65_536;
const UNKNOWN = 0x7fffffff;

export const roundsOf = (result: number): number => Math.ceil(result / ROUND);

/** The highest speed a car can reach in one direction before the paper ends: 1 + 2 + ... + speed has to fit. */
const topSpeed = (length: number): number => Math.floor((Math.sqrt(8 * length + 1) - 1) / 2);

/**
 * The best possible result for one car alone, from every point, at every
 * speed, with any number of laps left. It is worked out backwards from the
 * finish, so there is no guessing: every entry is exact, crashes included.
 * On a big track that takes a while, so it is done in pieces: call `work`
 * until it says that the table is finished, and only then ask it anything.
 */
export class RaceTable {
  /** Lines of points: the index of a point is `y * across + x`. */
  readonly across: number;
  readonly #track: Track;
  readonly #points: number;
  readonly #maxX: number;
  readonly #maxY: number;
  readonly #speeds: number;
  /** One lap more than the race has, for a car that rolled backwards over the line. */
  readonly #mostLaps: number;
  /** The points on the track. Only these get a place in the table, which keeps big tracks small. */
  readonly #onTrack: readonly number[];
  /** The place of each point in that list, or -1 off the track. */
  readonly #place: Int32Array;
  /** For each point and new speed: 0 is a crash, otherwise 2 plus the way the move crosses the line. */
  readonly #moves: Uint8Array;
  readonly #best: Int32Array;
  readonly #ground: OpenGround;
  /** The work that is still to be done, which pauses at every `yield`. */
  readonly #steps: Iterator<void>;

  constructor(track: Track, laps: number) {
    this.#track = track;
    this.across = track.width + 1;
    this.#points = this.across * (track.height + 1);
    this.#maxX = topSpeed(track.width);
    this.#maxY = topSpeed(track.height);
    this.#speeds = (2 * this.#maxX + 1) * (2 * this.#maxY + 1);
    this.#mostLaps = laps + 1;
    this.#ground = new OpenGround(track);
    this.#onTrack = Array.from({ length: this.#points }, (_, point) => point).filter((point) =>
      this.#ground.isClear(point % this.across, Math.floor(point / this.across), 0, 0));
    this.#place = new Int32Array(this.#points).fill(-1);
    this.#onTrack.forEach((point, place) => (this.#place[point] = place));
    this.#moves = new Uint8Array(this.#onTrack.length * this.#speeds);
    this.#best = new Int32Array(this.#onTrack.length * this.#speeds * this.#mostLaps).fill(UNKNOWN);
    this.#steps = this.#fill();
  }

  /** The memory it takes, in bytes. */
  get size(): number {
    return this.#moves.byteLength + this.#best.byteLength;
  }

  /** Works on the table for about this many milliseconds. Returns whether it is finished. */
  work(time = Infinity): boolean {
    const end = performance.now() + time;
    while (!this.#steps.next().done) if (performance.now() >= end) return false;
    return true;
  }

  *#fill(): Generator<void> {
    yield* this.#findMoves();
    yield* this.#solve();
  }

  /** What a move with the new speed `vx, vy` does: 0 is a crash, otherwise 2 plus the way it crosses the line. */
  move(point: number, vx: number, vy: number): number {
    if (Math.abs(vx) > this.#maxX || Math.abs(vy) > this.#maxY) return 0;
    return this.#moves[this.#place[point]! * this.#speeds + this.#speed(vx, vy)] ?? 0;
  }

  /** The best result from here on, counted from now. */
  best(lapsLeft: number, point: number, vx: number, vy: number): number {
    return this.#best[this.#state(Math.min(lapsLeft, this.#mostLaps), point, this.#speed(vx, vy))]!;
  }

  past(point: number): number {
    return pastLine(this.#track, { x: point % this.across, y: Math.floor(point / this.across) });
  }

  #speed(vx: number, vy: number): number {
    return (vy + this.#maxY) * (2 * this.#maxX + 1) + vx + this.#maxX;
  }

  #state(lapsLeft: number, point: number, speed: number): number {
    return ((lapsLeft - 1) * this.#onTrack.length + this.#place[point]!) * this.#speeds + speed;
  }

  /** Whether a car can have this speed here at all. It needs room behind it to have sped up. */
  #possible(x: number, y: number, vx: number, vy: number): boolean {
    if (Math.abs(vx) > this.#maxX || Math.abs(vy) > this.#maxY) return false;
    const roomX = vx > 0 ? x : this.#track.width - x;
    const roomY = vy > 0 ? y : this.#track.height - y;
    return (Math.abs(vx) * (Math.abs(vx) + 1)) / 2 <= roomX && (Math.abs(vy) * (Math.abs(vy) + 1)) / 2 <= roomY;
  }

  /** Calls back for every speed that is possible at a point. */
  #eachSpeed(x: number, y: number, call: (vx: number, vy: number) => void): void {
    for (let vy = -this.#maxY; vy <= this.#maxY; vy++) {
      for (let vx = -this.#maxX; vx <= this.#maxX; vx++) if (this.#possible(x, y, vx, vy)) call(vx, vy);
    }
  }

  *#findMoves(): Generator<void> {
    for (const point of this.#onTrack) {
      const x = point % this.across;
      const y = Math.floor(point / this.across);
      this.#eachSpeed(x, y, (vx, vy) => {
        // Looking from where the move ends, because the speed has to be possible there.
        const from = { x: x - vx, y: y - vy };
        if (from.x < 0 || from.y < 0 || from.x > this.#track.width || from.y > this.#track.height) return;
        const start = this.#place[point - vy * this.across - vx]!;
        if (start === -1 || !this.#ground.isClear(from.x, from.y, vx, vy)) return;
        this.#moves[start * this.#speeds + this.#speed(vx, vy)] = 2 + lineCrossing(this.#track, from, { x, y });
      });
      yield;
    }
  }

  *#solve(): Generator<void> {
    /** Positions by the number of rounds they need. Every step back costs at least one round. */
    const waiting: number[][] = [];
    const improve = (lapsLeft: number, point: number, x: number, y: number, vx: number, vy: number, result: number): void => {
      if (!this.#possible(x, y, vx, vy)) return;
      const state = this.#state(lapsLeft, point, this.#speed(vx, vy));
      const before = this.#best[state]!;
      if (result >= before) return;
      this.#best[state] = result;
      const rounds = roundsOf(result);
      if (before === UNKNOWN || roundsOf(before) !== rounds) (waiting[rounds] ??= []).push(state);
    };
    /** Passes a result back to every position that can make the move `vx, vy` to get to it. */
    const stepBack = (lapsLeft: number, x: number, y: number, vx: number, vy: number, result: number): void => {
      const point = y * this.across + x;
      for (const a of ACCELS) improve(lapsLeft, point, x, y, vx - a.x, vy - a.y, result);
    };

    for (const point of this.#onTrack) {
      const x = point % this.across;
      const y = Math.floor(point / this.across);
      this.#eachSpeed(x, y, (vx, vy) => {
        const from = { x: x - vx, y: y - vy };
        if (from.x < 0 || from.y < 0 || from.x > this.#track.width || from.y > this.#track.height) return;
        if (this.move(point - vy * this.across - vx, vx, vy) === 3) stepBack(1, from.x, from.y, vx, vy, ROUND - this.past(point));
      });
      yield;
    }

    let sinceYield = 0;
    for (let rounds = 1; rounds < waiting.length; rounds++) {
      for (const state of waiting[rounds] ?? []) {
        if (++sinceYield % 1000 === 0) yield;
        const result = this.#best[state]!;
        // A quicker way from here turned up while it was waiting.
        if (roundsOf(result) !== rounds) continue;
        const speed = state % this.#speeds;
        const rest = Math.floor(state / this.#speeds);
        const point = this.#onTrack[rest % this.#onTrack.length]!;
        const lapsLeft = Math.floor(rest / this.#onTrack.length) + 1;
        const vx = (speed % (2 * this.#maxX + 1)) - this.#maxX;
        const vy = Math.floor(speed / (2 * this.#maxX + 1)) - this.#maxY;
        const x = point % this.across;
        const y = Math.floor(point / this.across);

        const from = { x: x - vx, y: y - vy };
        if (from.x >= 0 && from.y >= 0 && from.x <= this.#track.width && from.y <= this.#track.height) {
          const move = this.move(point - vy * this.across - vx, vx, vy);
          const lapsBefore = lapsLeft + move - 2;
          if (move > 0 && lapsBefore >= 1 && lapsBefore <= this.#mostLaps) stepBack(lapsBefore, from.x, from.y, vx, vy, result + ROUND);
        }
        // A car standing here may also have crashed here.
        if (vx === 0 && vy === 0) {
          this.#eachSpeed(x, y, (ux, uy) => {
            let penalty = Infinity;
            for (const a of ACCELS) {
              if (this.move(point, ux + a.x, uy + a.y) === 0) penalty = Math.min(penalty, crashPenalty(speedOf({ x: ux + a.x, y: uy + a.y })));
            }
            if (penalty !== Infinity) improve(lapsLeft, point, x, y, ux, uy, result + (1 + penalty) * ROUND);
          });
        }
      }
      // These are done with. Letting go of them keeps the memory small on long races.
      delete waiting[rounds];
    }
  }
}

interface Racer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  lapsLeft: number;
  /** Rounds used so far, and those still to be missed after a crash. */
  rounds: number;
  missing: number;
  /** The result once finished, or 0 while racing. */
  finished: number;
}

interface Choice {
  readonly accel: Accel;
  readonly after: Racer;
  readonly result: number;
}

class OutOfTime extends Error {}

/**
 * Looks ahead through the moves of all cars. A race with more than two cars is
 * seen as one duel with each rival, in which the remaining cars simply take
 * their own quickest way.
 */
class Duel {
  readonly #table: RaceTable;
  readonly #cars: Racer[];
  readonly #me: number;
  /** How many more positions may be looked at. */
  #left: number;

  constructor(table: RaceTable, state: RaceState, positions: number) {
    this.#table = table;
    this.#left = positions;
    this.#me = state.current;
    this.#cars = state.cars.map((car): Racer => ({
      x: car.pos.x,
      y: car.pos.y,
      vx: car.vel.x,
      vy: car.vel.y,
      lapsLeft: state.config.laps - car.laps,
      rounds: car.turns,
      missing: car.missing,
      finished: car.finishedPast === null ? 0 : car.turns * ROUND - car.finishedPast,
    }));
  }

  chooseMove(): Accel {
    const choices = this.#choices(this.#me);
    const rivals = this.#cars.flatMap((_, i) => (i === this.#me ? [] : [i]));
    let best = choices[0]!;
    if (choices.length === 1) return best.accel;
    try {
      for (let depth = 2; depth <= DEEPEST; depth++) {
        // The best move so far goes first, which lets most of the others be dismissed quickly.
        const order = [best, ...choices.filter((c) => c !== best)];
        let bestLead = -Infinity;
        let bestNow = best;
        for (const choice of order) {
          let lead = Infinity;
          for (const rival of rivals) {
            lead = Math.min(lead, this.#play(this.#me, choice.after, () => this.#lead(this.#me, rival, depth - 1, bestLead, lead)));
            if (lead <= bestLead) break;
          }
          if (lead > bestLead) {
            bestLead = lead;
            bestNow = choice;
          }
        }
        best = bestNow;
      }
    } catch (error) {
      if (!(error instanceof OutOfTime)) throw error;
    }
    return best.accel;
  }

  /** Lets a car make its move, asks for the outcome and puts the car back. */
  #play(car: number, after: Racer, outcome: () => number): number {
    const before = this.#cars[car]!;
    this.#cars[car] = after;
    try {
      return outcome();
    } finally {
      this.#cars[car] = before;
    }
  }

  /** The result a car ends up with if nobody gets in its way. */
  #result(car: Racer): number {
    if (car.finished) return car.finished;
    return (car.rounds + car.missing) * ROUND + this.#table.best(car.lapsLeft, car.y * this.#table.across + car.x, car.vx, car.vy);
  }

  /**
   * How far this AI finishes ahead of the rival when both do their best, after
   * `last` has moved. Alpha and beta are the leads that already make a line pointless.
   */
  #lead(last: number, rival: number, depth: number, alpha: number, beta: number): number {
    if (--this.#left < 0) throw new OutOfTime();
    let current = last + 1;
    if (current === this.#cars.length) {
      if (this.#cars.some((c) => c.finished)) return this.#standing(rival);
      current = 0;
    }
    if (depth <= 0 || !this.#canMeet(rival, depth)) return this.#standing(rival);

    const car = this.#cars[current]!;
    if (car.missing > 0) {
      const after = { ...car, missing: car.missing - 1, rounds: car.rounds + 1 };
      return this.#play(current, after, () => this.#lead(current, rival, depth, alpha, beta));
    }
    const choices = this.#choices(current);
    if (current !== this.#me && current !== rival) {
      return this.#play(current, choices[0]!.after, () => this.#lead(current, rival, depth, alpha, beta));
    }
    const mine = current === this.#me;
    let best = mine ? -Infinity : Infinity;
    for (const choice of choices) {
      const lead = this.#play(current, choice.after, () => this.#lead(current, rival, depth - 1, alpha, beta));
      if (mine) alpha = Math.max(alpha, (best = Math.max(best, lead)));
      else beta = Math.min(beta, (best = Math.min(best, lead)));
      if (alpha >= beta) break;
    }
    return best;
  }

  #standing(rival: number): number {
    return this.#result(this.#cars[rival]!) - this.#result(this.#cars[this.#me]!);
  }

  /** Whether any car can get in the way of these two within this many moves. If not, the table already knows the outcome. */
  #canMeet(rival: number, depth: number): boolean {
    const moves = Math.ceil(depth / 2) + 1;
    const reach = (c: Racer): number => moves * Math.max(Math.abs(c.vx), Math.abs(c.vy)) + (moves * (moves + 1)) / 2;
    return [this.#me, rival].some((i) => {
      const a = this.#cars[i]!;
      return this.#cars.some((b, j) => j !== i && !b.finished && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= reach(a) + reach(b));
    });
  }

  /** What a car can do now, the best for itself first. Follows the same rules as `moveOptions` and `playMove`. */
  #choices(index: number): Choice[] {
    const car = this.#cars[index]!;
    const point = car.y * this.#table.across + car.x;
    const found: Choice[] = [];
    const add = (accel: Accel, after: Racer): void => {
      found.push({ accel, after, result: this.#result(after) });
    };
    const crash = (accel: Accel): void => {
      const missing = crashPenalty(speedOf({ x: car.vx + accel.x, y: car.vy + accel.y }));
      add(accel, { ...car, vx: 0, vy: 0, rounds: car.rounds + 1, missing });
    };
    for (const accel of ACCELS) {
      const vx = car.vx + accel.x;
      const vy = car.vy + accel.y;
      const move = this.#table.move(point, vx, vy);
      if (move === 0) {
        crash(accel);
        continue;
      }
      const to = { x: car.x + vx, y: car.y + vy };
      if (this.#isBlocked(index, car, to)) continue;
      const lapsLeft = car.lapsLeft - (move - 2);
      const rounds = car.rounds + 1;
      const finished = lapsLeft <= 0 ? rounds * ROUND - this.#table.past(to.y * this.#table.across + to.x) : 0;
      add(accel, { ...to, vx, vy, lapsLeft, rounds, missing: 0, finished });
    }
    // Fully boxed in by other cars: every move is a crash.
    if (found.length === 0) ACCELS.forEach(crash);
    return found.sort((a, b) => a.result - b.result);
  }

  #isBlocked(index: number, from: Point, to: Point): boolean {
    return this.#cars.some((other, i) => i !== index && !other.finished && isOnSegment(other, from, to));
  }
}

const tables = new Map<string, RaceTable>();
/** Room for all tables together, in bytes. The biggest built-in track needs 39 MB for 5 laps. */
const ROOM_FOR_TABLES = 128 * 1024 * 1024;

/** The table for a race, which may not be finished yet. The ones not needed for the longest time make room for new ones. */
function tableFor(track: Track, laps: number): RaceTable {
  const key = JSON.stringify([track, laps]);
  const table = tables.get(key) ?? new RaceTable(track, laps);
  tables.delete(key);
  let size = table.size;
  for (const other of tables.values()) size += other.size;
  for (const [old, other] of tables) {
    if (size <= ROOM_FOR_TABLES) break;
    tables.delete(old);
    size -= other.size;
  }
  tables.set(key, table);
  return table;
}

function tableOf(track: Track, laps: number): RaceTable {
  const table = tableFor(track, laps);
  table.work();
  return table;
}

/** Works ahead on what hard and perfect need for a race, for about this many milliseconds. Returns whether it is finished. */
export const prepareTable = ({ track, laps }: RaceConfig, time: number): boolean => tableFor(track, laps).work(time);

/** The best result the current car can still reach after a safe move, if nobody gets in its way. Lower is better. */
export function resultAfter(state: RaceState, { x, y }: Point): number {
  const { track, laps } = state.config;
  const { pos, laps: done } = state.cars[state.current]!;
  const table = tableOf(track, laps);
  const point = y * table.across + x;
  const lapsLeft = laps - done - lineCrossing(track, pos, { x, y });
  return lapsLeft <= 0 ? -table.past(point) : table.best(lapsLeft, point, x - pos.x, y - pos.y);
}

/**
 * Picks the move for the perfect level. Alone it always finishes in the fewest
 * possible turns. Near other cars it looks several moves ahead, gets out of
 * their way or into it, and counts on them to do the same.
 */
export function perfectMove(state: RaceState, positions = POSITIONS_PER_MOVE): Accel {
  return new Duel(tableOf(state.config.track, state.config.laps), state, positions).chooseMove();
}
