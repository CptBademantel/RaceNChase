export const TIME_MODES = ['none', 'rapid', 'blitz', 'bullet'] as const;
export type TimeMode = (typeof TIME_MODES)[number];

/** Seconds. A clock starts full and gets `perTurn` back after every turn, but never more than it started with. */
export interface TimeLimit {
  readonly start: number;
  readonly perTurn: number;
}

/**
 * The clock never fills above its start, so time saved on a straight cannot
 * pay for planning a whole lap, and a mode feels the same on every track.
 */
export const TIME_LIMITS: Readonly<Record<TimeMode, TimeLimit | null>> = {
  none: null,
  rapid: { start: 60, perTurn: 10 },
  blitz: { start: 30, perTurn: 5 },
  bullet: { start: 10, perTurn: 2 },
};
