import type { Rival, RunRequest } from '../../shared/protocol.ts';
import { TIME_MODES } from '../../shared/rules/time.ts';
import { isObject, isZoneKinds, type ParsersOf } from './form.ts';

function toRival(v: unknown): Rival | null {
  if (v === 'nobody' || v === 'own') return v;
  return isObject(v) && typeof v.friend === 'string' ? { friend: v.friend } : null;
}

export const runsParsers: ParsersOf<RunRequest> = {
  bestRuns: (m) =>
    typeof m.trackId === 'string' && typeof m.laps === 'number' && isZoneKinds(m.zones)
      ? { type: 'bestRuns', trackId: m.trackId, laps: m.laps, zones: m.zones, traits: m.traits === true }
      : null,
  solo: (m) => {
    const time = TIME_MODES.find((t) => t === m.time);
    const against = toRival(m.against);
    return typeof m.trackId === 'string' && typeof m.laps === 'number' && time && isZoneKinds(m.zones) && typeof m.name === 'string' && against
      ? { type: 'solo', trackId: m.trackId, laps: m.laps, time, zones: m.zones, traits: m.traits === true, name: m.name, against }
      : null;
  },
};
