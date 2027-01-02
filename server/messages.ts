import type { ClientMessage } from '../shared/protocol.ts';
import { accountsParsers } from './messages/accounts.ts';
import { adminParsers } from './messages/admin.ts';
import { chatParsers } from './messages/chat.ts';
import { friendsParsers } from './messages/friends.ts';
import { garageParsers } from './messages/garage.ts';
import { garminParsers } from './messages/garmin.ts';
import { isObject, type Fields, type ParsersOf } from './messages/form.ts';
import { raceSetupParsers } from './messages/race-setup.ts';
import { racesParsers } from './messages/races.ts';
import { reportsParsers } from './messages/reports.ts';
import { runsParsers } from './messages/runs.ts';
import { tournamentsParsers } from './messages/tournaments.ts';
import { tracksParsers } from './messages/tracks.ts';
import { watchingParsers } from './messages/watching.ts';

/** Every message that a browser can send. Each feature has its own file in messages/. */
const PARSERS: ParsersOf<ClientMessage> = {
  ...accountsParsers,
  ...adminParsers,
  ...chatParsers,
  ...friendsParsers,
  ...garageParsers,
  ...garminParsers,
  ...raceSetupParsers,
  ...racesParsers,
  ...reportsParsers,
  ...runsParsers,
  ...tournamentsParsers,
  ...tracksParsers,
  ...watchingParsers,
};

/** Checks a message from a browser. Returns null for anything that is not exactly what the game sends. */
export function parseMessage(text: string): ClientMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(m) || typeof m.type !== 'string' || !Object.hasOwn(PARSERS, m.type)) return null;
  const parse: (fields: Fields) => ClientMessage | null = PARSERS[m.type as ClientMessage['type']];
  return parse(m);
}
