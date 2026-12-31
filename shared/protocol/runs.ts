import type { TimeMode } from '../rules/time.ts';
import type { ZoneKind } from '../rules/track.ts';
import type { Build } from '../garage.ts';

/** A saved run that somebody can race against. */
export interface BestRunView {
  /** Who drove it. */
  readonly name: string;
  /** Whether it belongs to this device or its account. The others are those of friends. */
  readonly yours: boolean;
  readonly turns: number;
  /** The car and upgrades it was driven with, or null when all cars drove the same. */
  readonly build: Build | null;
}

/** Whose best run to race against. A friend goes by the name of the account. */
export type Rival = 'nobody' | 'own' | { readonly friend: string };

/** Messages from the browser. */
export type RunRequest =
  /** Asks for the best runs that this device can race against. With `traits` those in which cars drove differently. */
  | { readonly type: 'bestRuns'; readonly trackId: string; readonly laps: number; readonly zones: readonly ZoneKind[]; readonly traits?: boolean }
  /** Starts a race of one car, right away. With `traits` it drives as it is set up in the garage. */
  | { readonly type: 'solo'; readonly trackId: string; readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly traits?: boolean; readonly name: string; readonly against: Rival };

/** Messages from the server. */
export type RunNews =
  /** Answers a question for best runs, which it repeats. */
  | { readonly type: 'bestRuns'; readonly trackId: string; readonly laps: number; readonly zones: readonly ZoneKind[]; readonly traits: boolean; readonly runs: readonly BestRunView[] };
