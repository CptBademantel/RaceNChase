import { MAX_NAME_LENGTH, type AdminRequest } from '../../shared/protocol.ts';
import type { ParsersOf } from './form.ts';

export const adminParsers: ParsersOf<AdminRequest> = {
  makeLink: (m) => typeof m.note === 'string' ? { type: 'makeLink', note: m.note } : null,
  makePinLink: (m) => typeof m.name === 'string' ? { type: 'makePinLink', name: m.name } : null,
  cancelLink: (m) => Number.isSafeInteger(m.id) ? { type: 'cancelLink', id: m.id as number } : null,
  findPlayers: (m) => typeof m.text === 'string' && m.text.length <= MAX_NAME_LENGTH ? { type: 'findPlayers', text: m.text } : null,
  setAdmin: (m) => typeof m.name === 'string' && typeof m.admin === 'boolean' ? { type: 'setAdmin', name: m.name, admin: m.admin } : null,
  block: (m) => typeof m.name === 'string' && typeof m.blocked === 'boolean' ? { type: 'block', name: m.name, blocked: m.blocked } : null,
};
