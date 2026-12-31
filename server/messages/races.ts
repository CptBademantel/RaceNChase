import { AI_LEVELS, CAR_COLORS, type RaceRequest } from '../../shared/protocol.ts';
import type { Accel } from '../../shared/rules/race.ts';
import { TIME_MODES } from '../../shared/rules/time.ts';
import { CAR_RULES } from '../../shared/upgrades.ts';
import { isObject, isZoneKinds, type Fields, type ParsersOf } from './form.ts';

const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 8 && v.every((n) => typeof n === 'string');
const isStep = (v: unknown): v is -1 | 0 | 1 => v === -1 || v === 0 || v === 1;
/** Some cars can brake by two, across or down. The rules know which cars, and when. */
const isHardBrake = (a: unknown, b: unknown): a is 2 | -2 => (a === 2 || a === -2) && b === 0;

function toAccel(v: unknown): Accel | null {
  if (!isObject(v)) return null;
  const { x, y } = v;
  if (isStep(x) && isStep(y)) return { x, y };
  if (isHardBrake(x, y)) return { x, y: 0 };
  return isHardBrake(y, x) ? { x: 0, y } : null;
}

const visitOf = (m: Fields): { visit?: number } => (typeof m.visit === 'number' ? { visit: m.visit } : {});

export const racesParsers: ParsersOf<RaceRequest> = {
  create: (m) => {
    const time = TIME_MODES.find((t) => t === m.time);
    const cars = CAR_RULES.find((c) => c === m.cars);
    return typeof m.trackId === 'string' && typeof m.laps === 'number' && time && isZoneKinds(m.zones) && isNames(m.names) && (m.cars === undefined || cars)
      ? { type: 'create', trackId: m.trackId, laps: m.laps, time, zones: m.zones, rated: m.rated === true, ...(cars && { cars }), names: m.names }
      : null;
  },
  open: (m) => typeof m.code === 'string' ? { type: 'open', code: m.code, ...visitOf(m) } : null,
  close: (m) => ({ type: 'close', ...visitOf(m) }),
  join: (m) => typeof m.code === 'string' && isNames(m.names) ? { type: 'join', code: m.code, names: m.names } : null,
  leave: () => ({ type: 'leave' }),
  addAi: (m) => {
    const level = AI_LEVELS.find((l) => l === m.level);
    return level ? { type: 'addAi', level } : null;
  },
  removeAi: (m) => typeof m.seat === 'number' ? { type: 'removeAi', seat: m.seat } : null,
  setColor: (m) => {
    const color = CAR_COLORS.find((c) => c === m.color);
    return color && typeof m.seat === 'number' ? { type: 'setColor', seat: m.seat, color } : null;
  },
  start: () => ({ type: 'start' }),
  move: (m) => {
    const accel = toAccel(m.accel);
    return typeof m.turn === 'number' && accel ? { type: 'move', turn: m.turn, accel } : null;
  },
  premove: (m) => {
    const accel = toAccel(m.accel);
    return typeof m.step === 'number' && (accel || m.accel === null) ? { type: 'premove', step: m.step, accel } : null;
  },
  undo: (m) => typeof m.turn === 'number' ? { type: 'undo', turn: m.turn } : null,
  giveUp: (m) => typeof m.seat === 'number' ? { type: 'giveUp', seat: m.seat } : null,
  rematch: () => ({ type: 'rematch' }),
  backToLobby: () => ({ type: 'backToLobby' }),
};
