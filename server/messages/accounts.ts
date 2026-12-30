import type { AccountRequest, LoginRequest } from '../../shared/protocol.ts';
import { isZoneKinds, type ParsersOf } from './form.ts';

/** The browser knows which themes there are. Here it only has to look like the name of one. */
const isTheme = (v: unknown): v is string => typeof v === 'string' && /^[a-z]{1,20}$/.test(v);

const isSecret = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

export const accountsParsers: ParsersOf<LoginRequest | AccountRequest> = {
  hello: (m) => isSecret(m.token) && (m.session === undefined || isSecret(m.session)) ? { type: 'hello', token: m.token, ...(m.session === undefined ? {} : { session: m.session }) } : null,
  register: (m) =>
    typeof m.name === 'string' && typeof m.pin === 'string' && (m.link === undefined || typeof m.link === 'string')
      ? { type: 'register', name: m.name, pin: m.pin, ...(m.link === undefined ? {} : { link: m.link }) }
      : null,
  login: (m) => typeof m.name === 'string' && typeof m.pin === 'string' ? { type: 'login', name: m.name, pin: m.pin } : null,
  usePinLink: (m) => typeof m.link === 'string' && typeof m.pin === 'string' ? { type: 'usePinLink', link: m.link, pin: m.pin } : null,
  logout: () => ({ type: 'logout' }),
  saveSettings: (m) =>
    (m.theme === undefined || isTheme(m.theme)) && (m.zones === undefined || isZoneKinds(m.zones))
      ? { type: 'saveSettings', ...(m.theme === undefined ? {} : { theme: m.theme }), ...(m.zones === undefined ? {} : { zones: m.zones }) }
      : null,
  deleteAccount: (m) => typeof m.pin === 'string' ? { type: 'deleteAccount', pin: m.pin } : null,
  changePin: (m) => typeof m.old === 'string' && typeof m.pin === 'string' ? { type: 'changePin', old: m.old, pin: m.pin } : null,
};
