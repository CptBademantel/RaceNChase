import type { Point } from '../shared/rules/geometry.ts';
import { crashPenalty, speedOf, traitsOf, waysOn, type Accel, type RaceConfig, type RaceState, type Traits } from '../shared/rules/race.ts';
import { mostGain, speedIndex, steerTables, zoneAt, type SteerTable } from '../shared/rules/steering.ts';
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

/**
 * How much room a car needs behind it to have sped up, by speed and up to the
 * highest speed that fits: 1 + 2 + ... + speed, or bigger steps with a turbo.
 */
function roomFor(length: number, gain: number): number[] {
  const rooms = [0];
  for (;;) {
    const speed = rooms.length;
    const room = speed + (rooms[speed - gain] ?? 0);
    if (room > length) return rooms;
    rooms.push(room);
  }
}

/**
 * The best possible result for one car alone, from every point, at every
 * speed, with any number of laps left. It is worked out backwards from the
 * finish, so there is no guessing: every entry is exact, crashes included.
 * With a top speed it only knows of moves up to that speed. Cars with other traits need a table each.
 * On a big track that takes a while, so it is done in pieces: call `work`
 * until it says that the table is finished, and only then ask it anything.
 */
export class RaceTable {
  /** Lines of points: the index of a point is `y * across + x`. */
  readonly across: number;
  /** The most speed a car can gain in one turn. */
  readonly gain: number;
  readonly #track: Track;
  readonly #traits: Traits | undefined;
  readonly #topSpeed: number;
  readonly #points: number;
  readonly #roomX: readonly number[];
  readonly #roomY: readonly number[];
  readonly #maxX: number;
  readonly #maxY: number;
  readonly #speeds: number;
  /** One lap more than the race has, for a car that rolled backwards over the line. */
  readonly #mostLaps: number;
  /** The points on the track. Only these get a place in the table, which keeps big tracks small. */
  readonly #onTrack: readonly number[];
  /** The place of each point in that list, or -1 off the track. */
  readonly #place: Int32Array;
  /** What steering does at each place, which depends on its zone. */
  readonly #steering: readonly SteerTable[];
  /** For each point and new speed: 0 is a crash, otherwise 2 plus the way the move crosses the line. */
  readonly #moves: Uint8Array;
  readonly #best: Int32Array;
  readonly #ground: OpenGround;
  /** The work that is still to be done, which pauses at every `yield`. */
  readonly #steps: Iterator<void>;

  constructor(track: Track, laps: number, topSpeed = Infinity, traits?: Traits) {
    this.#track = track;
    this.#traits = traits;
    this.#topSpeed = topSpeed;
    this.across = track.width + 1;
    this.#points = this.across * (track.height + 1);
    const gain = mostGain(track, traits);
    this.gain = Math.max(gain.x, gain.y);
    this.#roomX = roomFor(track.width, gain.x);
    this.#roomY = roomFor(track.height, gain.y);
    this.#maxX = Math.min(this.#roomX.length - 1, topSpeed);
    this.#maxY = Math.min(this.#roomY.length - 1, topSpeed);
    this.#speeds = (2 * this.#maxX + 1) * (2 * this.#maxY + 1);
    this.#mostLaps = laps + 1;
    this.#ground = new OpenGround(track);
    this.#onTrack = Array.from({ length: this.#points }, (_, point) => point).filter((point) =>
      this.#ground.isClear(point % this.across, Math.floor(point / this.across), 0, 0));
    this.#place = new Int32Array(this.#points).fill(-1);
    this.#onTrack.forEach((point, place) => (this.#place[point] = place));
    const tables = steerTables({ x: this.#maxX, y: this.#maxY }, traits);
    this.#steering = this.#onTrack.map((point) => tables(zoneAt(track, { x: point % this.across, y: Math.floor(point / this.across) })));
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

  /** The best result from here on, counted from now. A car too fast for this table, which has to be another one's, counts as slower. */
  best(lapsLeft: number, point: number, vx: number, vy: number): number {
    const x = Math.max(-this.#maxX, Math.min(vx, this.#maxX));
    const y = Math.max(-this.#maxY, Math.min(vy, this.#maxY));
    return this.#best[this.#state(Math.min(lapsLeft, this.#mostLaps), point, this.#speed(x, y))]!;
  }

  past(point: number): number {
    return pastLine(this.#track, { x: point % this.across, y: Math.floor(point / this.across) });
  }

  #speed(vx: number, vy: number): number {
    return speedIndex({ x: this.#maxX, y: this.#maxY }, vx, vy);
  }

  #state(lapsLeft: number, point: number, speed: number): number {
    return ((lapsLeft - 1) * this.#onTrack.length + this.#place[point]!) * this.#speeds + speed;
  }

  /** Whether a car can have this speed here at all. It needs room behind it to have sped up. */
  #possible(x: number, y: number, vx: number, vy: number): boolean {
    if (Math.abs(vx) > this.#maxX || Math.abs(vy) > this.#maxY) return false;
    const roomX = vx > 0 ? x : this.#track.width - x;
    const roomY = vy > 0 ? y : this.#track.height - y;
    return this.#roomX[Math.abs(vx)]! <= roomX && this.#roomY[Math.abs(vy)]! <= roomY;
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
      for (const v of this.#steering[this.#place[point]!]!.before[this.#speed(vx, vy)]!) improve(lapsLeft, point, x, y, v.x, v.y, result);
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
          const { after } = this.#steering[this.#place[point]!]!;
          this.#eachSpeed(x, y, (ux, uy) => {
            let penalty = Infinity;
            for (const v of after[this.#speed(ux, uy)]!) {
              if (speedOf(v) <= this.#topSpeed && this.move(point, v.x, v.y) === 0) penalty = Math.min(penalty, crashPenalty(speedOf(v), this.#traits));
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
  readonly #track: Track;
  /** By car, since cars with other traits have other tables. */
  readonly #tables: readonly RaceTable[];
  readonly #traits: readonly Traits[];
  readonly #cars: Racer[];
  readonly #me: number;
  /** How many more positions may be looked at. */
  #left: number;

  constructor(tables: readonly RaceTable[], state: RaceState, positions: number) {
    this.#track = state.config.track;
    this.#tables = tables;
    this.#traits = state.cars.map((_, i) => traitsOf(state.config, i));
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
  #result(car: Racer, index: number): number {
    if (car.finished) return car.finished;
    return (car.rounds + car.missing) * ROUND + this.#tables[index]!.best(car.lapsLeft, car.y * this.#tables[index]!.across + car.x, car.vx, car.vy);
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
    return this.#result(this.#cars[rival]!, rival) - this.#result(this.#cars[this.#me]!, this.#me);
  }

  /** Whether any car can get in the way of these two within this many moves. If not, the table already knows the outcome. */
  #canMeet(rival: number, depth: number): boolean {
    const moves = Math.ceil(depth / 2) + 1;
    const reach = (c: Racer, i: number): number => moves * Math.max(Math.abs(c.vx), Math.abs(c.vy)) + (this.#tables[i]!.gain * moves * (moves + 1)) / 2;
    return [this.#me, rival].some((i) => {
      const a = this.#cars[i]!;
      return this.#cars.some((b, j) => j !== i && !b.finished && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= reach(a, i) + reach(b, j));
    });
  }

  /** What a car can do now, the best for itself first. */
  #choices(index: number): Choice[] {
    const car = this.#cars[index]!;
    const table = this.#tables[index]!;
    const traits = this.#traits[index];
    const point = car.y * table.across + car.x;
    const others = this.#cars.filter((other, i) => i !== index && !other.finished);
    const rounds = car.rounds + 1;
    return waysOn(this.#track, car, { x: car.vx, y: car.vy }, others, (_, vel) => table.move(point, vel.x, vel.y) === 0, traits)
      .filter((way) => way.kind !== 'blocked')
      .map(({ accel, to, kind }): Choice => {
        const vx = to.x - car.x;
        const vy = to.y - car.y;
        let after: Racer = { ...car, vx: 0, vy: 0, rounds, missing: crashPenalty(speedOf({ x: vx, y: vy }), traits) };
        if (kind === 'safe') {
          const lapsLeft = car.lapsLeft - (table.move(point, vx, vy) - 2);
          const finished = lapsLeft <= 0 ? rounds * ROUND - table.past(to.y * table.across + to.x) : 0;
          after = { x: to.x, y: to.y, vx, vy, lapsLeft, rounds, missing: 0, finished };
        }
        return { accel, after, result: this.#result(after, index) };
      })
      .sort((a, b) => a.result - b.result);
  }
}

const tables = new Map<string, RaceTable>();
/** Room for all tables together, in bytes. The biggest built-in track needs 74 MB for 5 laps, and 108 MB for a car with a strong turbo. */
const ROOM_FOR_TABLES = 336 * 1024 * 1024;

const keyOf = ({ track, laps }: RaceConfig, topSpeed: number, traits: Traits): string => JSON.stringify([track, laps, topSpeed, traits]);

/** The table for a car in a race, which may not be finished yet. The ones not needed for the longest time make room for new ones. */
function tableFor(config: RaceConfig, topSpeed: number, traits: Traits): RaceTable {
  const key = keyOf(config, topSpeed, traits);
  const table = tables.get(key) ?? new RaceTable(config.track, config.laps, topSpeed, traits);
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

/** Whether the tables for all cars of a race fit next to each other, by their keys. Remembered, since finding out can push tables out. */
const fitting = new Map<string, boolean>();
const FITTING_KEPT = 200;

function fitTogether(config: RaceConfig, different: readonly Traits[]): boolean {
  if (different.length === 1) return true;
  const key = JSON.stringify(different.map((traits) => keyOf(config, Infinity, traits)));
  let fits = fitting.get(key);
  if (fits === undefined) {
    fits = different.reduce((size, traits) => size + tableFor(config, Infinity, traits).size, 0) <= ROOM_FOR_TABLES;
    if (fitting.size >= FITTING_KEPT) fitting.clear();
    fitting.set(key, fits);
  }
  return fits;
}

/**
 * The tables with which a perfect car looks at itself and at the others, by car. Where the tables of all cars
 * do not fit into the memory, it thinks of the others as cars like its own.
 */
function duelTables(config: RaceConfig, player: number): RaceTable[] {
  const traits = Array.from({ length: config.players }, (_, i) => traitsOf(config, i));
  const different = [...new Map(traits.map((t) => [JSON.stringify(t), t])).values()];
  const own = traits[player]!;
  const found = new Map((fitTogether(config, different) ? different : [own]).map((t) => [JSON.stringify(t), tableFor(config, Infinity, t)]));
  return traits.map((t) => found.get(JSON.stringify(t)) ?? found.get(JSON.stringify(own))!);
}

/** Works ahead on what a car with this top speed needs, for about this many milliseconds. Returns whether it is finished. */
export const prepareTable = (config: RaceConfig, player: number, topSpeed: number, time: number): boolean => tableFor(config, topSpeed, traitsOf(config, player)).work(time);

/** The same for a car that also looks at what the others can do. */
export function prepareDuel(config: RaceConfig, player: number, time: number): boolean {
  const end = performance.now() + time;
  return duelTables(config, player).every((table) => table.work(Math.max(end - performance.now(), 0)));
}

/** The best result the current car can still reach after a safe move, if nobody gets in its way. Lower is better. */
export function resultAfter(state: RaceState, { x, y }: Point, topSpeed: number): number {
  const { config, current } = state;
  const { pos, laps: done } = state.cars[current]!;
  const table = tableFor(config, topSpeed, traitsOf(config, current));
  table.work();
  const point = y * table.across + x;
  const lapsLeft = config.laps - done - lineCrossing(config.track, pos, { x, y });
  return lapsLeft <= 0 ? -table.past(point) : table.best(lapsLeft, point, x - pos.x, y - pos.y);
}

/**
 * Picks the move for the perfect level. Alone it always finishes in the fewest
 * possible turns. Near other cars it looks several moves ahead, gets out of
 * their way or into it, and counts on them to do the same.
 */
export function perfectMove(state: RaceState, positions = POSITIONS_PER_MOVE): Accel {
  const found = duelTables(state.config, state.current);
  for (const table of found) table.work();
  return new Duel(found, state, positions).chooseMove();
}
