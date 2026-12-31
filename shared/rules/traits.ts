/**
 * What makes a car drive differently from the others. Everything that is left out works as for the classic car,
 * so a car without traits follows the plain rules. steering.ts and race.ts apply them.
 *
 * A race keeps a copy of the traits it is driven with. So other numbers for a car change no race that is already saved.
 */
export interface Traits {
  /** A car that a turbo has pushed beyond this comes back down as quickly as it can. */
  readonly topSpeed?: number;
  /** Oil and gravel do nothing to it. */
  readonly grip?: true;
  /** A turbo pushes it two squares instead of one, once it has some speed. */
  readonly strongTurbo?: true;
  /** From this speed on it can change its speed across or down, but not both at once. */
  readonly straightFrom?: number;
  /** From this speed on it can also brake by two squares, across or down. */
  readonly brakeFrom?: number;
  /** Misses a third of its speed in turns after a crash, or all of it, instead of half. */
  readonly crash?: 'light' | 'heavy';
  /** Misses this many more turns after a crash. */
  readonly missMore?: number;
}

export const NO_TRAITS: Traits = {};

/**
 * The speed from which a strong turbo is strong. Tracks are checked for places where a slow car could get stuck,
 * see `canGetStuck`. Up to this speed every car can do whatever the plain rules allow, so that check holds for all.
 */
export const STRONG_FROM = 3;

/** How many turns a car misses after a crash at this speed. */
export function crashPenalty(speed: number, { crash, missMore = 0 }: Traits = NO_TRAITS): number {
  return Math.ceil(speed / (crash === 'light' ? 3 : crash === 'heavy' ? 1 : 2)) + missMore;
}
