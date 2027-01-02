import type { RaceSetupRequest } from '../../shared/protocol.ts';
import { TIME_MODES } from '../../shared/rules/time.ts';
import { CAR_RULES } from '../../shared/upgrades.ts';
import { isObject, isZoneKinds, type ParsersOf } from './form.ts';

export const raceSetupParsers: ParsersOf<RaceSetupRequest> = {
  setUpRace: ({ setup }) => {
    if (!isObject(setup)) return null;
    const { trackId, laps, zones, rated } = setup;
    const time = TIME_MODES.find((t) => t === setup.time);
    const cars = CAR_RULES.find((c) => c === setup.cars);
    if (trackId !== undefined && typeof trackId !== 'string') return null;
    if (laps !== undefined && typeof laps !== 'number') return null;
    if (zones !== undefined && !isZoneKinds(zones)) return null;
    if (rated !== undefined && typeof rated !== 'boolean') return null;
    if (setup.time !== undefined && !time) return null;
    if (setup.cars !== undefined && !cars) return null;
    return {
      type: 'setUpRace',
      setup: { ...(trackId !== undefined && { trackId }), ...(laps !== undefined && { laps }), ...(zones && { zones }), ...(time && { time }), ...(rated !== undefined && { rated }), ...(cars && { cars }) },
    };
  },
};
