import { playsIn } from '../races/seats.ts';
import type { Client, Live } from './live.ts';

/** Follows which race or tournament each browser looks at. */
export interface Presence {
  readonly lookAt: (client: Client, code: string | null, tournament: string | null) => Pick<Client, 'code' | 'tournament'>;
  readonly refreshPresence: (token: string) => Promise<void>;
  readonly lookedAway: (token: string, before: Pick<Client, 'code' | 'tournament'>) => Promise<void>;
}

export function presence(live: Live): Presence {
  const { clients, store } = live;

  /** Changes what a browser looks at. Returns what it looked at before. */
  const lookAt = (client: Client, code: string | null, tournament: string | null): Pick<Client, 'code' | 'tournament'> => {
    const before = { code: client.code, tournament: client.tournament };
    Object.assign(client, { code, tournament });
    return before;
  };

  /** Shows other players that a device came or went. */
  const refreshPresence = async (token: string): Promise<void> => {
    for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) {
      const race = await store.races.find(code);
      if (race?.seats.some((s) => s.owner === token)) await live.sendRace(race);
      const tournament = race ? null : await store.tournaments.find(code);
      if (tournament?.entrants.some((e) => e.owner === token)) await live.sendTournament(tournament);
    }
  };

  /** Call when a device has stopped looking at a race, since the clock rests once every player has. */
  const lookedAway = async (token: string, { code, tournament }: Pick<Client, 'code' | 'tournament'>): Promise<void> => {
    if (tournament && await live.isEntrant(tournament, token)) return live.refreshTournament(tournament);
    const race = code === null ? null : await store.races.find(code);
    if (!race) return;
    if (!playsIn(race, token)) return live.sendWatchers(race);
    await live.sendRace(race);
    await live.sendLists();
  };

  return { refreshPresence, lookAt, lookedAway };
}
