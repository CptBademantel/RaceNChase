import type { ChatLine } from '../../shared/protocol.ts';
import { accountOf } from '../accounts.ts';
import { UserError } from '../errors.ts';
import { colorOf } from '../races/seats.ts';
import type { RaceRecord } from '../store.ts';
import type { Client, Handlers, Live } from './live.ts';

/** Lines that one account or device can write in a minute. */
const MAX_LINES = 20;
const MINUTE = 60_000;

/** Shows what people say at a race to everyone who has it on the screen. */
export interface ChatScreens {
  readonly sendChat: (client: Client, race: RaceRecord) => Promise<void>;
  readonly say: (token: string, code: string, text: string) => Promise<void>;
}

/** On one line, without characters that nobody can see. */
const tidy = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();

export function chatScreens(live: Live): ChatScreens {
  const { clients, store } = live;

  /** When each account or device wrote its latest lines. */
  const written = new Map<string, readonly number[]>();

  const countLine = (token: string, now: number): void => {
    for (const [who, times] of written) if (now - times.at(-1)! >= MINUTE) written.delete(who);
    const times = (written.get(token) ?? []).filter((t) => now - t < MINUTE);
    if (times.length >= MAX_LINES) throw new UserError('You are writing too fast. Wait a moment.');
    written.set(token, [...times, now]);
  };

  /** Who is talking: the players at that screen, or else the account of somebody who only watches. Guests only read, since nobody could keep one out. */
  const speaker = async (race: RaceRecord, token: string): Promise<Pick<ChatLine, 'name' | 'color'>> => {
    const id = accountOf(token);
    const account = id === null ? null : await store.accounts.find(id);
    if (!account) throw new UserError('Log in to write.');
    const seats = race.seats.flatMap((s, i) => (s.owner === token ? [i] : []));
    if (seats.length > 0) return { name: seats.map((i) => race.seats[i]!.name).join(' & '), color: colorOf(race.seats, seats[0]!) };
    return { name: account.name, color: null };
  };

  const sendChat = async (client: Client, { code, solo }: RaceRecord): Promise<void> => {
    if (!solo) live.send(client, { type: 'chat', code, lines: await store.chat.of(code) });
  };

  const say = async (token: string, code: string, raw: string): Promise<void> => {
    const text = tidy(raw);
    const race = await live.races.get(code);
    if (!text || race.solo) return;
    const who = await speaker(race, token);
    const at = Date.now();
    countLine(token, at);
    const line = await store.chat.add(code, accountOf(token), { ...who, text, at });
    for (const c of clients) if (c.token && c.code === code) live.send(c, { type: 'said', code, line });
  };

  return { sendChat, say };
}

export const chatMessages = (live: Live): Handlers<'say'> => ({
  say: async (m, { client, token }) => {
    // The writer may have gone to another race on the way, whose players this was not meant for.
    if (client.code !== m.code) throw new UserError('You have left that race, so your message was not sent.');
    await live.say(token, m.code, m.text);
    live.send(client, { type: 'heard', code: m.code });
  },
});
