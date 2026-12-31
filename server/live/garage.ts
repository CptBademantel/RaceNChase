import { chooseLook } from '../garage.ts';
import { requireAccount, type Handlers, type Live, type ScreenHandlers } from './live.ts';

/** Cars and upgrades that drive differently are only for accounts. A guest in such a race drives the Classic. */
export const NEEDS_ACCOUNT = 'Cars that drive differently and upgrades are for players with an account. Log in or create one.';

export const garageMessages = (live: Live): Handlers<'chooseLook'> => ({
  chooseLook: async ({ car, trail, parts }, by) => {
    const account = requireAccount(by);
    await chooseLook(live.store, account, { ...(car && { car }), ...(trail && { trail }), ...(parts && { parts }) });
    // Everyone who looks at a race of this player sees the new look right away.
    const codes = new Set([...live.clients].flatMap((c) => (c.token === by.token && c.code !== null && c.code !== c.tournament ? [c.code] : [])));
    for (const code of codes) {
      const race = await live.store.races.find(code);
      if (race?.seats.some((s) => s.account === account)) await live.sendRace(race);
    }
  },
});

export const buildMessages = (live: Live): ScreenHandlers<'setBuild'> => ({
  setBuild: async ({ seat, car, parts }, by, code) => {
    requireAccount(by, NEEDS_ACCOUNT);
    return live.showRace(by, await live.races.lobby.setBuild(by.token, code, seat, { car, parts }));
  },
});
