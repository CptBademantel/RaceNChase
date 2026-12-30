import { AI_LEVELS, CAR_COLORS, WATCH_MODES, type ClientMessage, type Rival } from '../shared/protocol.ts';
import { TRACK_LIMITS, type TrackDraft } from '../shared/rules/draft.ts';
import type { Point } from '../shared/rules/geometry.ts';
import type { Accel } from '../shared/rules/race.ts';
import { TIME_MODES } from '../shared/rules/time.ts';
import { MAX_ROUNDS, TOURNAMENT_FORMATS } from '../shared/rules/tournament.ts';
import { ZONE_KINDS, type Zone, type ZoneKind } from '../shared/rules/track.ts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 8 && v.every((n) => typeof n === 'string');
const isTrackIds = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX_ROUNDS && v.every((id) => typeof id === 'string');
const isStep = (v: unknown): v is -1 | 0 | 1 => v === -1 || v === 0 || v === 1;

const toAccel = (v: unknown): Accel | null => (isObject(v) && isStep(v.x) && isStep(v.y) ? { x: v.x, y: v.y } : null);

const toPoint = (v: unknown): Point | null =>
  isObject(v) && Number.isInteger(v.x) && Number.isInteger(v.y) ? { x: v.x as number, y: v.y as number } : null;

function toPoints(v: unknown): Point[] | null {
  if (!Array.isArray(v) || v.length > TRACK_LIMITS.corners) return null;
  const points = v.map(toPoint).filter((p) => p !== null);
  return points.length === v.length ? points : null;
}

const isZoneKinds = (v: unknown): v is ZoneKind[] => Array.isArray(v) && v.length <= ZONE_KINDS.length && v.every((k) => ZONE_KINDS.includes(k));

function toZone(v: unknown): Zone | null {
  if (!isObject(v)) return null;
  const area = toPoints(v.area);
  const push = toPoint(v.push);
  if (!area) return null;
  if (v.kind === 'turbo') return push && { kind: v.kind, area, push };
  return v.kind === 'oil' || v.kind === 'gravel' ? { kind: v.kind, area } : null;
}

/** Drawings without zones may leave them out. */
function toZones(v: unknown): Zone[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > TRACK_LIMITS.zones) return null;
  const zones = v.map(toZone).filter((z) => z !== null);
  return zones.length === v.length ? zones : null;
}

/** Checks only the form. Whether the drawing makes a track is up to the draft rules. */
function toDraft(v: unknown): TrackDraft | null {
  if (!isObject(v) || typeof v.name !== 'string' || typeof v.width !== 'number' || typeof v.height !== 'number') return null;
  const outer = toPoints(v.outer);
  const inner = toPoints(v.inner);
  const [from, to, ...rest] = toPoints(v.line) ?? [];
  const forward = toPoint(v.forward);
  const zones = toZones(v.zones);
  if (!zones || !outer || !inner || !from || !to || rest.length > 0 || !forward) return null;
  return { name: v.name, width: v.width, height: v.height, outer, inner, line: [from, to], forward, zones };
}

function toRival(v: unknown): Rival | null {
  if (v === 'nobody' || v === 'own') return v;
  return isObject(v) && typeof v.friend === 'string' ? { friend: v.friend } : null;
}

/** Checks a message from a browser. Returns null for anything that is not exactly what the game sends. */
export function parseMessage(text: string): ClientMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(m)) return null;
  switch (m.type) {
    case 'hello':
      return typeof m.token === 'string' && /^[0-9a-f]{32}$/.test(m.token) ? { type: 'hello', token: m.token } : null;
    case 'create': {
      const time = TIME_MODES.find((t) => t === m.time);
      return typeof m.trackId === 'string' && typeof m.laps === 'number' && time && isZoneKinds(m.zones) && isNames(m.names)
        ? { type: 'create', trackId: m.trackId, laps: m.laps, time, zones: m.zones, rated: m.rated === true, names: m.names }
        : null;
    }
    case 'bestRuns':
      return typeof m.trackId === 'string' && typeof m.laps === 'number' && isZoneKinds(m.zones)
        ? { type: 'bestRuns', trackId: m.trackId, laps: m.laps, zones: m.zones }
        : null;
    case 'solo': {
      const time = TIME_MODES.find((t) => t === m.time);
      const against = toRival(m.against);
      return typeof m.trackId === 'string' && typeof m.laps === 'number' && time && isZoneKinds(m.zones) && typeof m.name === 'string' && against
        ? { type: 'solo', trackId: m.trackId, laps: m.laps, time, zones: m.zones, name: m.name, against }
        : null;
    }
    case 'createTournament': {
      const time = TIME_MODES.find((t) => t === m.time);
      const format = TOURNAMENT_FORMATS.find((f) => f === m.format);
      return typeof m.name === 'string' && format && isTrackIds(m.trackIds) && typeof m.laps === 'number' && time && isZoneKinds(m.zones) && typeof m.rated === 'boolean' && typeof m.player === 'string'
        ? { type: 'createTournament', name: m.name, format, trackIds: m.trackIds, laps: m.laps, time, zones: m.zones, rated: m.rated, player: m.player }
        : null;
    }
    case 'removeEntrant':
      return typeof m.entrant === 'number' ? { type: 'removeEntrant', entrant: m.entrant } : null;
    case 'open':
      return typeof m.code === 'string' ? { type: 'open', code: m.code } : null;
    case 'join':
      return typeof m.code === 'string' && isNames(m.names) ? { type: 'join', code: m.code, names: m.names } : null;
    case 'move': {
      const accel = toAccel(m.accel);
      return typeof m.turn === 'number' && accel ? { type: 'move', turn: m.turn, accel } : null;
    }
    case 'premove': {
      const accel = toAccel(m.accel);
      return typeof m.step === 'number' && (accel || m.accel === null) ? { type: 'premove', step: m.step, accel } : null;
    }
    case 'addAi': {
      const level = AI_LEVELS.find((l) => l === m.level);
      return level ? { type: 'addAi', level } : null;
    }
    case 'removeAi':
      return typeof m.seat === 'number' ? { type: 'removeAi', seat: m.seat } : null;
    case 'saveTrack': {
      const draft = toDraft(m.draft);
      return draft && (m.id === null || typeof m.id === 'string') ? { type: 'saveTrack', id: m.id, draft } : null;
    }
    case 'deleteTrack':
      return typeof m.id === 'string' ? { type: 'deleteTrack', id: m.id } : null;
    case 'setColor': {
      const color = CAR_COLORS.find((c) => c === m.color);
      return color && typeof m.seat === 'number' ? { type: 'setColor', seat: m.seat, color } : null;
    }
    case 'register':
      return typeof m.name === 'string' && typeof m.pin === 'string' && (m.link === undefined || typeof m.link === 'string')
        ? { type: 'register', name: m.name, pin: m.pin, ...(m.link === undefined ? {} : { link: m.link }) }
        : null;
    case 'login':
      return typeof m.name === 'string' && typeof m.pin === 'string' ? { type: 'login', name: m.name, pin: m.pin } : null;
    case 'usePinLink':
      return typeof m.link === 'string' && typeof m.pin === 'string' ? { type: 'usePinLink', link: m.link, pin: m.pin } : null;
    case 'makeLink':
      return typeof m.note === 'string' ? { type: 'makeLink', note: m.note } : null;
    case 'cancelLink':
      return Number.isSafeInteger(m.id) ? { type: 'cancelLink', id: m.id as number } : null;
    case 'block':
      return typeof m.name === 'string' && typeof m.blocked === 'boolean' ? { type: 'block', name: m.name, blocked: m.blocked } : null;
    case 'changePin':
      return typeof m.old === 'string' && typeof m.pin === 'string' ? { type: 'changePin', old: m.old, pin: m.pin } : null;
    case 'addFriend':
    case 'removeFriend':
    case 'invite':
    case 'makePinLink':
      return typeof m.name === 'string' ? { type: m.type, name: m.name } : null;
    case 'declineInvite':
      return typeof m.code === 'string' ? { type: 'declineInvite', code: m.code } : null;
    case 'setWatch': {
      const watch = WATCH_MODES.find((w) => w === m.watch);
      return watch ? { type: 'setWatch', watch } : null;
    }
    case 'undo':
      return typeof m.turn === 'number' ? { type: 'undo', turn: m.turn } : null;
    case 'close':
    case 'leave':
    case 'start':
    case 'rematch':
    case 'logout':
      return { type: m.type };
    default:
      return null;
  }
}
