import type { TimeMode } from '../../shared/rules/time.ts';
import type { ZoneKind } from '../../shared/rules/track.ts';
import type { CarRules } from '../../shared/upgrades.ts';
import { savedZoneKinds } from '../zones.ts';

interface Choice {
  /** The id of the track. */
  track: string;
  laps: number;
  time: TimeMode;
  rated: boolean;
  /** Whether cars drive differently. */
  cars: CarRules;
  /** The kinds of zones to race with. */
  zones: readonly ZoneKind[];
}

/** What is picked on the home page for the next race. */
export const choice: Choice = { track: '', laps: 1, time: 'none', rated: true, cars: 'same', zones: savedZoneKinds() };
