import type { TournamentRequest } from '../../shared/protocol.ts';
import { TIME_MODES } from '../../shared/rules/time.ts';
import { MAX_ROUNDS, TOURNAMENT_FORMATS } from '../../shared/rules/tournament.ts';
import { isZoneKinds, type ParsersOf } from './form.ts';

const isTrackIds = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX_ROUNDS && v.every((id) => typeof id === 'string');

export const tournamentsParsers: ParsersOf<TournamentRequest> = {
  createTournament: (m) => {
    const time = TIME_MODES.find((t) => t === m.time);
    const format = TOURNAMENT_FORMATS.find((f) => f === m.format);
    return typeof m.name === 'string' && format && isTrackIds(m.trackIds) && typeof m.laps === 'number' && time && isZoneKinds(m.zones) && typeof m.rated === 'boolean' && typeof m.player === 'string'
      ? { type: 'createTournament', name: m.name, format, trackIds: m.trackIds, laps: m.laps, time, zones: m.zones, rated: m.rated, player: m.player }
      : null;
  },
  removeEntrant: (m) => typeof m.entrant === 'number' ? { type: 'removeEntrant', entrant: m.entrant } : null,
};
