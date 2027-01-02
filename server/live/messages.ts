import type { ClientMessage } from '../../shared/protocol.ts';
import { accountOf } from '../accounts.ts';
import { AddressLimit } from '../address-limit.ts';
import { accountMessages, loginMessages } from './accounts.ts';
import { adminMessages } from './admin.ts';
import { chatMessages } from './chat.ts';
import { deletionMessages } from './deletion.ts';
import { friendMessages } from './friends.ts';
import { buildMessages, garageMessages } from './garage.ts';
import { garminMessages } from './garmin.ts';
import type { Client, Handlers, Live } from './live.ts';
import { raceSetupMessages } from './race-setup.ts';
import { raceMessages, raceScreenMessages } from './races.ts';
import { reportMessages } from './reports.ts';
import { runMessages } from './runs.ts';
import { tournamentMessages, tournamentScreenMessages } from './tournaments.ts';
import { trackMessages } from './tracks.ts';
import { watchScreenMessages } from './watching.ts';

/** New races from one address in ten minutes. Everyone who drives alone and starts again makes one each time. */
const MAX_NEW_RACES = 100;
const NEW_RACES: readonly ClientMessage['type'][] = ['create', 'createTournament', 'solo'];

type AnyHandler = (message: ClientMessage, ...rest: unknown[]) => Promise<void> | void;

/** The function for a message, or undefined when it has no meaning here. */
const handlerFor = (handlers: object, { type }: ClientMessage): AnyHandler | undefined => (handlers as Record<string, AnyHandler>)[type];

/** Answers the messages of browsers. Each feature brings the functions for its own messages. */
export function messageHandler(live: Live): (client: Client, message: ClientMessage) => Promise<void> {
  const withoutLogin = loginMessages(live);
  const atRace = {
    ...buildMessages(live),
    ...raceScreenMessages(live),
    ...raceSetupMessages(live),
    ...watchScreenMessages(live),
  };
  const newRaces = new AddressLimit(MAX_NEW_RACES, 10 * 60_000, 'There have been very many new races from your network. Try again in a few minutes.');
  const atTournament = tournamentScreenMessages(live);
  type Elsewhere = 'hello' | keyof typeof withoutLogin | keyof typeof atRace | keyof typeof atTournament;
  // The type makes sure that no message is left without an answer.
  const anywhere: Handlers<Exclude<ClientMessage['type'], Elsewhere>> = {
    ...accountMessages(live),
    ...adminMessages(live),
    ...chatMessages(live),
    ...deletionMessages(live),
    ...friendMessages(live),
    ...garageMessages(live),
    ...garminMessages(live),
    ...raceMessages(live),
    ...reportMessages(live),
    ...runMessages(live),
    ...tournamentMessages(live),
    ...trackMessages(live),
  };

  return async (client, message) => {
    if (message.type === 'hello') return live.hello(client, message.token, message.session ?? null);
    const { device } = client;
    if (!device) return;
    // What was meant for an account must not be done as somebody else.
    if (!(await live.isStillLoggedIn(client))) return live.send(client, { type: 'error', message: 'You have been logged out.' });
    const { token } = client;
    const guest = { client, device, account: accountOf(token) };
    const login = handlerFor(withoutLogin, message);
    if (login) return login(message, guest);

    // Nothing below this line works on a server that wants a login first.
    if (!token) return live.send(client, { type: 'locked' });
    const visitor = { ...guest, token };
    if (NEW_RACES.includes(message.type)) {
      newRaces.check(client.address);
      newRaces.count(client.address);
    }
    const handle = handlerFor(anywhere, message);
    if (handle) return handle(message, visitor);
    const { code } = client;
    if (code) return handlerFor(code === client.tournament ? atTournament : atRace, message)?.(message, visitor, code);
  };
}
