import { AI_LEVELS, type ClientMessage } from '../shared/protocol.ts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 8 && v.every((n) => typeof n === 'string');
const isStep = (v: unknown): v is -1 | 0 | 1 => v === -1 || v === 0 || v === 1;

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
    case 'create':
      return typeof m.trackId === 'string' && typeof m.laps === 'number' && isNames(m.names)
        ? { type: 'create', trackId: m.trackId, laps: m.laps, names: m.names }
        : null;
    case 'open':
      return typeof m.code === 'string' ? { type: 'open', code: m.code } : null;
    case 'join':
      return typeof m.code === 'string' && isNames(m.names) ? { type: 'join', code: m.code, names: m.names } : null;
    case 'move':
      return typeof m.turn === 'number' && isObject(m.accel) && isStep(m.accel.x) && isStep(m.accel.y)
        ? { type: 'move', turn: m.turn, accel: { x: m.accel.x, y: m.accel.y } }
        : null;
    case 'addAi': {
      const level = AI_LEVELS.find((l) => l === m.level);
      return level ? { type: 'addAi', level } : null;
    }
    case 'removeAi':
      return typeof m.seat === 'number' ? { type: 'removeAi', seat: m.seat } : null;
    case 'undo':
      return typeof m.turn === 'number' ? { type: 'undo', turn: m.turn } : null;
    case 'close':
    case 'leave':
    case 'start':
    case 'rematch':
      return { type: m.type };
    default:
      return null;
  }
}
