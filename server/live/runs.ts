import { withZones } from '../../shared/rules/track.ts';
import { ownerKey } from '../accounts.ts';
import { UserError } from '../errors.ts';
import { bestRuns } from '../runs.ts';
import { NEEDS_ACCOUNT } from './garage.ts';
import { requireAccount, type Handlers, type Live } from './live.ts';

export const runMessages = (live: Live): Handlers<'bestRuns' | 'solo'> => ({
  bestRuns: async ({ trackId, laps, zones, traits = false }, { client, token, account }) => {
    const friends = account === null ? [] : (await live.accounts.friends(account)).friends;
    const runs = await bestRuns(live.store, token, friends, withZones(await live.tracks.get(trackId), zones), laps, traits);
    return live.send(client, { type: 'bestRuns', trackId, laps, zones, traits, runs });
  },
  solo: async (m, by) => {
    const { against } = m;
    if (m.traits) requireAccount(by, NEEDS_ACCOUNT);
    const friend = typeof against === 'string' ? null : (await live.accounts.friends(requireAccount(by))).friends.find((f) => f.name === against.friend);
    if (friend === undefined) throw new UserError('You can only race the best runs of friends.');
    const rival = friend ? ownerKey(friend.id) : against === 'own' ? by.token : null;
    return live.showRace(by, await live.races.solo.create(by.token, m.trackId, m.laps, m.time, m.zones, m.name, rival, m.traits));
  },
});
