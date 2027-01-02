import type { RaceSummary, RaceView } from '../../shared/protocol.ts';
import { PLAIN } from '../../shared/garage.ts';
import type { Rating } from '../../shared/rules/rating.ts';
import { RULES_VERSION } from '../../shared/rules/version.ts';
import type { RaceRecord, Store } from '../store.ts';
import type { TickingClocks } from './clock.ts';
import { ratingObstacle } from './rating.ts';
import { colorOf, hostOf, playsIn, roomFor } from './seats.ts';
import { buildsOf } from './builds.ts';
import { zonesOf } from './setup.ts';
import { firstStartOf, lastHumanMove, stateOf } from './state.ts';
import { mayWatch, maySee } from './watching.ts';

/** The race as one device gets to see it. */
export async function viewRace(store: Store, clocks: TickingClocks, race: RaceRecord, token: string, isConnected: (token: string) => boolean, watchers = 0, waitLeft = 0, outIn: (owner: string) => number | null = () => null): Promise<RaceView> {
  const winners = race.status === 'over' ? stateOf(race).winners : [];
  const mode = race.time ?? 'none';
  const obstacle = race.status === 'lobby' && race.rated ? ratingObstacle(race) : null;
  const accounts = mode === 'none' || race.results ? [] : race.seats.flatMap((s) => s.account ?? []);
  const ratings = await store.ratings.of(accounts);
  const ratingNow = (account: number | undefined): Rating | null =>
    mode !== 'none' && account !== undefined ? (ratings[accounts.indexOf(account)]?.[mode] ?? null) : null;
  const drivers = race.seats.flatMap((s) => s.account ?? []);
  const picked = await store.garage.picked(drivers);
  const builds = race.cars ? await buildsOf(store, race) : null;
  return {
    code: race.code,
    status: race.status,
    track: race.track,
    zones: zonesOf(race),
    laps: race.laps,
    cars: race.cars ?? 'same',
    time: mode,
    clock: race.clock ? { left: clocks.left(race), running: clocks.has(race), expired: race.clock.expired } : null,
    raceNumber: (race.rematches ?? 0) + 1,
    rated: race.rated === true && obstacle === null,
    unratedReason: obstacle,
    seats: race.seats.map((s, i) => ({
      name: s.name,
      yours: s.owner === token,
      connected: s.owner === null || isConnected(s.owner),
      ai: s.ai ?? null,
      color: colorOf(race.seats, i),
      look: { ...(picked[drivers.indexOf(s.account ?? NaN)]?.look ?? PLAIN), ...(builds && { car: builds[i]!.car }) },
      build: builds?.[i] ?? null,
      traits: s.traits ?? null,
      wins: (s.wins ?? 0) + (winners.includes(i) ? 1 : 0),
      premove: s.owner === token ? (s.premove?.accel ?? null) : null,
      premoveLost: s.owner === token && s.premoveLost === true,
      out: s.out === true,
      outIn: s.owner === null || s.out ? null : outIn(s.owner),
      account: s.account !== undefined,
      rating: race.results?.[i]?.rating ?? ratingNow(s.account),
      ratingChange: race.results?.[i]?.change ?? null,
    })),
    solo: race.solo === true,
    firstStart: firstStartOf(race),
    ghost: race.ghost ? { name: race.ghost.name, run: race.ghost.run } : null,
    bests: race.bests ?? [],
    unlocks: race.unlocks ?? [],
    moves: race.moves,
    rules: RULES_VERSION,
    youHost: !race.tournament && hostOf(race) === token,
    tournament: race.tournament ?? null,
    waiting: race.waiting ? waitLeft : null,
    walkover: race.walkover ?? null,
    canUndo: !race.clock && !race.walkover && race.status !== 'lobby' && lastHumanMove(race)?.owner === token,
    watch: race.watch ?? 'everyone',
    watchers,
  };
}

/** Lobbies and running races that this device may see, and its own races. */
export function listRaces(token: string, friends: ReadonlySet<string>, recent: readonly RaceRecord[], isLive: (race: RaceRecord) => boolean): RaceSummary[] {
  return recent
    .filter((race) => playsIn(race, token) || (race.status === 'lobby' && maySee(race, token, friends)) || (race.status === 'racing' && mayWatch(race, token, friends) && isLive(race)))
    .map((race) => ({
      code: race.code,
      status: race.status,
      trackName: race.track.name,
      laps: race.laps,
      time: race.time ?? 'none',
      players: race.seats.map((s) => s.name),
      full: roomFor(race) === 0,
      yours: playsIn(race, token),
      live: race.status === 'racing' && isLive(race),
    }));
}
