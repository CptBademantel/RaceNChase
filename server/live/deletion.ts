import type { RaceRecord } from '../store.ts';
import { requireAccount, type Handlers, type Live } from './live.ts';

/** Deletes an account for good. Whoever is in the middle of something with it goes on without it. */
export function deletionMessages(live: Live): Handlers<'deleteAccount'> {
  const { accounts, clients, races, store, tournaments } = live;

  const leaveRace = async (token: string, race: RaceRecord): Promise<void> => {
    if (race.solo) return store.races.delete(race.code);
    if (race.status === 'lobby') {
      const left = await races.lobby.leave(token, race.code);
      return left ? live.sendRace(left) : undefined;
    }
    for (const seat of race.seats.keys()) {
      // The race may be over once the first of several cars at one screen has given up.
      const now = await races.get(race.code);
      if (now.status !== 'racing' || !races.isStillIn(now, seat) || now.seats[seat]!.owner !== token) continue;
      await live.update(await races.giveUp(token, race.code, seat));
    }
  };

  return {
    deleteAccount: async (m, by) => {
      const { token, device } = by;
      const account = requireAccount(by);
      await accounts.checkDelete(device, account, m.pin);
      for (const c of clients) {
        if (c.token !== token || c.code === null) continue;
        const before = live.lookAt(c, null, null);
        live.send(c, { type: 'closed' });
        await live.lookedAway(token, before);
      }
      // Tournaments come first, since they take care of their own races.
      const played = await store.tournaments.of(token);
      for (const t of played) {
        if (t.status === 'over' || t.entrants.some((e) => e.owner === token && e.left)) continue;
        const change = await tournaments.leave(token, t.code);
        if (change) await live.showChange(change);
      }
      const driven = await store.races.of(token);
      for (const race of driven) if (!race.tournament) await leaveRace(token, race);

      await accounts.delete(account);
      await live.identify();
      // The others see its new name.
      for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) {
        const race = driven.some((r) => r.code === code) ? await store.races.find(code) : null;
        const tournament = played.some((t) => t.code === code) ? await store.tournaments.find(code) : null;
        if (race) await live.sendRace(race);
        if (tournament) await live.sendTournament(tournament);
      }
    },
  };
}
