import { createHash } from 'node:crypto';
import { CAR_COLORS, type InviteView, type RaceSummary, type RaceView } from '../../shared/protocol.ts';
import type { Point } from '../../shared/rules/geometry.ts';
import { isOver, moveOptions, type RaceEvent, type RaceState } from '../../shared/rules/race.ts';
import type { RaceReplay } from '../../shared/rules/replay.ts';
import { Standings, winnersWithout } from '../../shared/rules/standings.ts';
import { ZONE_KINDS, type Track } from '../../shared/rules/track.ts';

// What a Garmin watch gets to see. It has little memory and a slow connection through the phone, so it knows no
// rules: the server says where the cars are and where the next move can go. Names are short and points are flat lists.

/** How many moves of each trail the watch draws. */
const TRAIL = 10;
const LISTED = 12;

export interface WatchTrack {
  readonly name: string;
  readonly w: number;
  readonly h: number;
  /** The walls and the start line, as x, y, x, y and so on. */
  readonly outer: readonly number[];
  readonly inner: readonly number[];
  readonly line: readonly number[];
  /** Each zone as its kind (0 oil, 1 gravel, 2 turbo), the way it pushes across and down, and then its corners. */
  readonly zones: readonly (readonly number[])[];
}

export interface WatchCar {
  readonly name: string;
  /** Its place in `CAR_COLORS`. */
  readonly color: number;
  readonly you: boolean;
  /** Where it has been, oldest first, as x, y, x, y. The last point is where it is now. */
  readonly trail: readonly number[];
  readonly laps: number;
  readonly speed: number;
  /** Whether it has finished or is out, and blocks nobody any more. */
  readonly gone: boolean;
}

export interface WatchRace {
  readonly at: 'race';
  readonly code: string;
  readonly status: RaceView['status'];
  readonly laps: number;
  /** Changes when the track does, so that the watch only loads each track once. */
  readonly key: string;
  readonly cars: readonly WatchCar[];
  /** The car that is up, or that won. */
  readonly current: number;
  readonly turn: number;
  /** The points this watch can pick now, each as x, y, the change of speed across and down, and 0 safe, 1 crash or 2 blocked. */
  readonly options: readonly (readonly number[])[];
  readonly title: string;
  readonly detail: string;
  /** Seconds left for the car that is up, or -1 without a clock that ticks. */
  readonly clock: number;
  readonly host: boolean;
  /** Whether this watch has a car in the race. */
  readonly plays: boolean;
  readonly undo: boolean;
  /** The seat that can give up, or -1. */
  readonly quit: number;
}

export interface WatchHome {
  readonly at: 'home';
  /** The name of the account, or null for a guest. */
  readonly me: string | null;
  /** Each race as its code and two lines of text. */
  readonly races: readonly (readonly [code: string, title: string, detail: string])[];
}

/** Nothing else works before somebody has typed this code in a browser. */
export interface WatchCode {
  readonly at: 'code';
  readonly code: string;
}

export type WatchScreen = WatchRace | WatchHome | WatchCode;

const flat = (points: readonly Point[]): number[] => points.flatMap((p) => [p.x, p.y]);

export const trackKey = (track: Track): string => createHash('sha256').update(JSON.stringify(track)).digest('hex').slice(0, 8);

export const watchTrack = (track: Track): WatchTrack => ({
  name: track.name,
  w: track.width,
  h: track.height,
  outer: flat(track.outer),
  inner: flat(track.inner),
  line: flat(track.line),
  zones: (track.zones ?? []).map((z) => [ZONE_KINDS.indexOf(z.kind), ...(z.kind === 'turbo' ? [z.push.x, z.push.y] : [0, 0]), ...flat(z.area)]),
});

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function describe(view: RaceView, event: RaceEvent): string {
  const { name, yours } = view.seats[event.player]!;
  const who = yours ? 'You' : name;
  switch (event.type) {
    case 'crash': return `${who} crashed: ${plural(event.missing, 'turn')} lost`;
    case 'missed': return `${who} missed a turn`;
    case 'lap': return `${who} finished lap ${event.laps}`;
    case 'finish': return `${who} finished`;
  }
}

function titleOf(view: RaceView, state: RaceState): string {
  if (view.status === 'lobby') return 'Lobby';
  if (view.waiting !== null) return 'Waiting';
  if (isOver(state)) {
    if (view.solo) return 'Finished';
    if (state.winners.length > 1) return 'A draw';
    const winner = view.seats[state.winners[0]!]!;
    return winner.yours ? 'You win!' : `${winner.name} wins`;
  }
  const seat = view.seats[state.current]!;
  return seat.yours ? 'Your turn' : seat.name;
}

function detailOf(view: RaceView, state: RaceState): string {
  if (view.status === 'lobby') return `${plural(view.seats.length, 'player')}, ${plural(view.laps, 'lap')}`;
  if (isOver(state) && !view.walkover) return plural(state.cars[state.winners[0]!]!.turns, 'turn');
  // The latest news about the own car matters most.
  const own = state.events.findLast((e) => view.seats[e.player]!.yours);
  const event = own ?? state.events.at(-1);
  return event ? describe(view, event) : '';
}

export function watchRace(view: RaceView, replay: RaceReplay): WatchRace {
  const { track, laps, seats } = view;
  const isLobby = view.status === 'lobby';
  const { state: played } = replay.of({
    track, laps, players: seats.length, firstStart: view.firstStart,
    ...(view.cars !== 'same' && { traits: seats.map((s) => s.traits ?? {}) }),
  }, view.moves);
  const state = isLobby ? played : { ...played, winners: view.walkover ?? winnersWithout((i) => seats[i]!.out, played, () => new Standings(track)) };
  const isRunning = view.status === 'racing' && !isOver(state) && view.waiting === null;
  const mayMove = isRunning && seats[state.current]!.yours;
  const quit = view.solo || view.tournament || !isRunning ? -1 : seats.findIndex((s, i) => s.yours && !s.out && state.cars[i]!.finishedPast === null);
  return {
    at: 'race',
    code: view.code,
    status: view.status,
    laps,
    key: trackKey(track),
    cars: seats.map((s, i) => {
      const { path, pos, vel, laps: done, finishedPast } = state.cars[i]!;
      const steps = path.filter((step) => step.kind === 'move').slice(-TRAIL);
      return {
        name: s.name, color: CAR_COLORS.indexOf(s.color), you: s.yours,
        trail: flat([...steps.map((step) => step.from), pos]),
        laps: Math.max(0, done), speed: Math.max(Math.abs(vel.x), Math.abs(vel.y)), gone: s.out || finishedPast !== null,
      };
    }),
    current: isOver(state) ? state.winners[0]! : state.current,
    turn: view.moves.length,
    options: mayMove ? moveOptions(state).map(({ to, accel, kind }) => [to.x, to.y, accel.x, accel.y, { safe: 0, crash: 1, blocked: 2 }[kind]]) : [],
    title: titleOf(view, state),
    detail: detailOf(view, state),
    clock: isRunning && view.clock?.running && seats[state.current]!.ai === null ? Math.ceil(view.clock.left[state.current]! / 1000) : -1,
    host: view.youHost,
    plays: seats.some((s) => s.yours),
    undo: view.canUndo,
    quit,
  };
}

/** Invites first, then the own races, then lobbies that still have room. Tournaments are only in the browser. */
export function watchHome(me: string | null, invites: readonly InviteView[], races: readonly RaceSummary[]): WatchHome {
  const open = invites.filter((i) => i.tournament === null);
  const others = races.filter((r) => !open.some((i) => i.code === r.code));
  const mine = others.filter((r) => r.yours && r.status !== 'over');
  const lobbies = others.filter((r) => !r.yours && r.status === 'lobby' && !r.full);
  return {
    at: 'home',
    me,
    races: [
      ...open.map((i) => [i.code, i.trackName, `Invite from ${i.from}`] as const),
      ...mine.map((r) => [r.code, r.trackName, `${r.status === 'lobby' ? 'Lobby' : 'Running'}: ${r.players.join(', ')}`] as const),
      ...lobbies.map((r) => [r.code, r.trackName, `Join ${r.players.join(', ')}`] as const),
    ].slice(0, LISTED),
  };
}
