import { isUnlocked, newlyUnlocked, TRAILS, type Build, type Look } from '../shared/garage.ts';
import type { RaceState } from '../shared/rules/race.ts';
import { tableOf } from '../shared/rules/tournament.ts';
import { withCar } from '../shared/upgrades.ts';
import { accountOf } from './accounts.ts';
import { UserError } from './errors.ts';
import { checkBuild } from './races/builds.ts';
import { stateOf } from './races/state.ts';
import type { DeedRecord, RaceRecord, Store, TournamentRecord } from './store.ts';

/**
 * What the accounts in a finished race have done in it. Guests who share the screen of an account count for
 * nobody. A car that did not reach the finish counts for nothing, or else two friends could win by giving up in turn.
 */
export function deedsOf(race: RaceRecord, state: RaceState): DeedRecord[] {
  const source = `${race.code}/${(race.rematches ?? 0) + 1}`;
  const isWinner = (seat: number): boolean => !race.solo && state.winners.includes(seat);
  return race.seats.flatMap(({ account }, i) => {
    const car = state.cars[i]!;
    if (account === undefined || car.finishedPast === null) return [];
    const deeds: DeedRecord[] = [{ account, deed: 'finish', source }, { account, deed: 'track', source: race.track.id }];
    if (race.bests?.some((b) => b.seat === i && b.before !== null)) deeds.push({ account, deed: 'record', source });
    if (!isWinner(i)) return deeds;
    deeds.push({ account, deed: 'win', source });
    if (car.path.every((step) => step.kind === 'move')) deeds.push({ account, deed: 'clean', source });
    if (race.seats.some((s, j) => (s.ai === 'hard' || s.ai === 'perfect') && !isWinner(j))) deeds.push({ account, deed: 'strong', source });
    return deeds;
  });
}

function cupDeeds(t: TournamentRecord): DeedRecord[] {
  if (t.status !== 'over') return [];
  return tableOf(t.format, t.entrants.length, t.rounds).flatMap(({ place, wins, player }) => {
    const { owner, left } = t.entrants[player]!;
    const account = accountOf(owner);
    return place === 1 && wins > 0 && !left && account !== null ? [{ account, deed: 'cup' as const, source: t.code }] : [];
  });
}

/** Counts a finished race, and says what it unlocked for whom. Taking the last move back does not take anything away again. */
export async function countRace(store: Store, race: RaceRecord, state: RaceState): Promise<NonNullable<RaceRecord['unlocks']>> {
  const deeds = deedsOf(race, state);
  const seats = race.seats.flatMap(({ account }, seat) => (deeds.some((d) => d.account === account) ? [{ seat, account: account! }] : []));
  const before = await Promise.all(seats.map((s) => store.garage.deeds(s.account)));
  await store.garage.add(deeds);
  const unlocks = await Promise.all(seats.map(async ({ seat, account }, i) => ({ seat, names: newlyUnlocked(before[i]!, await store.garage.deeds(account)) })));
  return unlocks.filter((u) => u.names.length > 0);
}

export const countCup = (store: Store, tournament: TournamentRecord): Promise<void> => store.garage.add(cupDeeds(tournament));

const COUNTED = 'deeds of old races';

/**
 * Counts what was done before there was a garage, once. A rematch takes the place of the race before it, of
 * which only the wins are left.
 */
export async function countOldRaces(store: Store): Promise<void> {
  if (await store.imports.has(COUNTED)) return;
  await store.together(async (inside) => {
    for (const race of await inside.races.all()) {
      const earlier = race.seats.flatMap(({ account, wins = 0 }): DeedRecord[] =>
        account === undefined ? [] : Array.from({ length: wins }, (_, i) => `${race.code}/${i + 1}`).flatMap((source) => [{ account, deed: 'finish', source }, { account, deed: 'win', source }]));
      await inside.garage.add([...earlier, ...(race.status === 'over' ? deedsOf(race, stateOf(race)) : [])]);
    }
    for (const tournament of await inside.tournaments.finished()) await countCup(inside, tournament);
    await inside.imports.add(COUNTED);
  });
}

/** Takes another car, trail or pair of upgrades out of the garage. */
export async function chooseLook(store: Store, account: number, choice: Partial<Look> & { readonly parts?: Build['parts'] }): Promise<void> {
  const deeds = await store.garage.deeds(account);
  const trail = TRAILS.find((t) => t.id === choice.trail);
  if (trail && !isUnlocked(trail, deeds)) throw new UserError('You have not unlocked that yet.');
  const [now] = await store.garage.picked([account]);
  const car = choice.car ?? now!.look.car;
  const build = choice.parts ? { car, parts: choice.parts } : withCar({ car, parts: now!.parts }, car);
  checkBuild(build, deeds);
  await store.garage.pick(account, { look: { car, trail: choice.trail ?? now!.look.trail }, parts: build.parts });
}
