import type { TimeMode } from '../rules/time.ts';
import type { ZoneKind } from '../rules/track.ts';

/** A saved run that somebody can race against. */
export interface BestRunView {
  /** Who drove it. */
  readonly name: string;
  /** Whether it belongs to this device or its account. The others are those of friends. */
  readonly yours: boolean;
  readonly turns: number;
}

/** Whose best run to race against. A friend goes by the name of the account. */
export type Rival = 'nobody' | 'own' | { readonly friend: string };

/** Messages from the browser. */
export type RunRequest =
  /** Asks for the best runs that this device can race against. */
  | { readonly type: 'bestRuns'; readonly trackId: string; readonly laps: number; readonly zones: readonly ZoneKind[] }
  /** Starts a race of one car, right away. */
  | { readonly type: 'solo'; readonly trackId: string; readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly name: string; readonly against: Rival };

/** Messages from the server. */
export type RunNews =
  /** Answers a question for best runs, which it repeats. */
  | { readonly type: 'bestRuns'; readonly trackId: string; readonly laps: number; readonly zones: readonly ZoneKind[]; readonly runs: readonly BestRunView[] };
