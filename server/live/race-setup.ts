import { NEEDS_ACCOUNT } from './garage.ts';
import { requireAccount, type Live, type ScreenHandlers } from './live.ts';

export const raceSetupMessages = (live: Live): ScreenHandlers<'setUpRace'> => ({
  setUpRace: async ({ setup }, by, code) => {
    if (setup.cars !== undefined && setup.cars !== 'same') requireAccount(by, NEEDS_ACCOUNT);
    return live.showRace(by, await live.races.lobby.setUp(by.token, code, setup));
  },
});
