import type { TimeMode } from '../rules/time.ts';
import type { ZoneKind } from '../rules/track.ts';
import type { CarRules } from '../upgrades.ts';

/** What the host can still change in the lobby. Whatever is missing stays as it is. */
export interface RaceSetup {
  readonly trackId?: string;
  readonly laps?: number;
  readonly zones?: readonly ZoneKind[];
  readonly time?: TimeMode;
  /** Counts only with a time limit and cars that all drive the same. */
  readonly rated?: boolean;
  readonly cars?: CarRules;
}

/** Messages from the browser. */
export type RaceSetupRequest = { readonly type: 'setUpRace'; readonly setup: RaceSetup };
