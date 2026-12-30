/**
 * The rules of a tournament, without anything about races or devices. Players are numbers: their place
 * in the list of players.
 */

export const TOURNAMENT_FORMATS = ['championship', 'knockout'] as const;
export type TournamentFormat = (typeof TOURNAMENT_FORMATS)[number];

export const MIN_ENTRANTS = 2;
export const MAX_ENTRANTS = 16;
export const MAX_ROUNDS = 10;
export const MAX_TOURNAMENT_NAME = 30;
/** What a tournament is called when its host does not give it a name. */
export const cupOf = (host: string): string => `${host}'s cup`;

/** Championship points for each place in a race. A car that drops out gets none. */
export const POINTS: readonly number[] = [5, 3, 2, 1];

/** Minutes that a race waits for missing players before it starts without them. */
export const WAIT_MINUTES = 3;
/** A player who runs out of time this many turns in a row is out of the race. */
export const MISSED_TURNS_ALLOWED = 3;

export interface Heat {
  /** Who drives, in the order of the starting grid. Knockout duels have two places, and null is an empty one. */
  readonly cars: readonly (number | null)[];
  /** The place of each car, or null for a car that dropped out or never came. Null until the race is over. */
  readonly places: readonly (number | null)[] | null;
}

export interface Row {
  readonly player: number;
  /** 1 for the leader. Players who are level share a place. */
  readonly place: number;
  readonly points: number;
  readonly wins: number;
}

export const pointsFor = (place: number | null): number => (place === null ? 0 : (POINTS[place - 1] ?? 0));

/** The championship table, the leader first: more points, then more wins. */
export function championshipTable(players: number, rounds: readonly (readonly Heat[])[]): Row[] {
  const rows = Array.from({ length: players }, (_, player) => ({ player, points: 0, wins: 0 }));
  for (const { cars, places } of rounds.flat()) {
    places?.forEach((place, i) => {
      const row = rows[cars[i] ?? -1];
      if (!row) return;
      row.points += pointsFor(place);
      // A free pass gives points, but nobody was beaten.
      if (place === 1 && cars.length > 1) row.wins++;
    });
  }
  const ahead = (a: (typeof rows)[number], b: (typeof rows)[number]): number => b.points - a.points || b.wins - a.wins;
  return [...rows].sort(ahead).map((row) => ({ ...row, place: 1 + rows.filter((other) => ahead(other, row) < 0).length }));
}

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** How many draws to compare when looking for races between players who have not met yet. */
const DRAWS = 300;

/** Whoever has sat out least so far. A draw decides between several. */
function drawFreePass(active: readonly number[], rounds: readonly (readonly Heat[])[], random: () => number): number {
  const passes = (player: number): number => rounds.flat().filter((heat) => heat.cars.length === 1 && heat.cars[0] === player).length;
  const least = Math.min(...active.map(passes));
  return shuffled(active.filter((player) => passes(player) === least), random)[0]!;
}

/**
 * Splits the players into as few races as possible, of nearly the same size. The draw is random, but
 * prefers players who have met least so far. In each race the best placed player starts last.
 * When there are only races of two for an odd number of players, one gets a free pass with the points of a win.
 */
export function drawHeats(active: readonly number[], perRace: number, rounds: readonly (readonly Heat[])[], random: () => number = Math.random): Heat[] {
  if (perRace === 2 && active.length % 2 === 1 && active.length > 1) {
    const free = drawFreePass(active, rounds, random);
    return [...drawHeats(active.filter((player) => player !== free), perRace, rounds, random), { cars: [free], places: [1] }];
  }
  const count = Math.max(...active, 0) + 1;
  const met = new Map<number, number>();
  const pairs = (cars: readonly (number | null)[]): number[] =>
    cars.flatMap((a, i) => cars.slice(i + 1).flatMap((b) => (a === null || b === null ? [] : [Math.min(a, b) * MAX_ENTRANTS + Math.max(a, b)])));
  for (const pair of rounds.flat().flatMap((heat) => pairs(heat.cars))) met.set(pair, (met.get(pair) ?? 0) + 1);

  const races = Math.ceil(active.length / perRace);
  let best: number[][] = [];
  let bestCost = Infinity;
  for (let n = 0; n < DRAWS && bestCost > 0; n++) {
    const order = shuffled(active, random);
    const split = Array.from({ length: races }, (_, i) => order.filter((_, j) => j % races === i));
    // Squared, so meeting one player three times is worse than meeting three players once.
    const cost = split.flatMap(pairs).reduce((sum, pair) => sum + (met.get(pair) ?? 0) ** 2, 0);
    if (cost < bestCost) [best, bestCost] = [split, cost];
  }
  if (rounds.length === 0) return best.map((cars) => ({ cars, places: null }));
  const table = championshipTable(count, rounds);
  const rank = (player: number): number => table.findIndex((row) => row.player === player);
  return best.map((cars) => ({ cars: cars.sort((a, b) => rank(b) - rank(a)), places: null }));
}

/** The first round of a knockout. Places that nobody fills are spread out, so no duel is empty on both sides. */
export function drawBracket(active: readonly number[], random: () => number = Math.random): Heat[] {
  const order = shuffled(active, random);
  let duels = 1;
  while (duels * 2 < order.length) duels *= 2;
  // Every second duel gets the next free pass, so those are spread over both halves of the bracket.
  const position = (i: number): number => (i % 2 === 0 ? i / 2 : (duels + i - 1) / 2);
  const cars = Array.from({ length: duels }, (_, i) => [order[i]!, null] as (number | null)[]);
  order.slice(duels).forEach((player, i) => (cars[position(i)]![1] = player));
  return cars.map((pair) => ({ cars: pair, places: null }));
}

/** Who goes on from a duel, or null when nobody does. After a draw it is the car that started second. */
export function duelWinner({ cars, places }: Heat): number | null {
  if (cars.includes(null)) return cars.find((c) => c !== null) ?? null;
  const winner = places?.lastIndexOf(1) ?? -1;
  return winner < 0 ? null : cars[winner]!;
}

/** The round after a finished one. `isActive` leaves out winners who have quit since. */
export function nextDuels(round: readonly Heat[], isActive: (player: number) => boolean, random: () => number = Math.random): Heat[] {
  const winners = round.map(duelWinner).map((w) => (w !== null && isActive(w) ? w : null));
  return Array.from({ length: winners.length / 2 }, (_, i) => {
    const pair = [winners[2 * i]!, winners[2 * i + 1]!];
    return { cars: random() < 0.5 ? pair : pair.reverse(), places: null };
  });
}

/** How many rounds a knockout with this many players takes. */
export const knockoutRounds = (players: number): number => Math.max(1, Math.ceil(Math.log2(players)));

/**
 * The final places in a knockout: the winner, then everyone by the round they went out in.
 * Players who go out in the same round share a place.
 */
export function knockoutTable(players: number, rounds: readonly (readonly Heat[])[]): Row[] {
  const reached = Array.from({ length: players }, () => 0);
  const wins = Array.from({ length: players }, () => 0);
  rounds.forEach((round, r) => round.forEach((heat) => {
    for (const car of heat.cars) if (car !== null) reached[car] = Math.max(reached[car]!, r + 1);
    const winner = heat.places || heat.cars.includes(null) ? duelWinner(heat) : null;
    if (winner === null) return;
    reached[winner] = r + 2;
    if (heat.places) wins[winner]!++;
  }));
  return reached
    .map((level, player) => ({ player, level, points: 0, wins: wins[player]!, place: 1 + reached.filter((other) => other > level).length }))
    .sort((a, b) => a.place - b.place)
    .map(({ level: _, ...row }) => row);
}

export const tableOf = (format: TournamentFormat, players: number, rounds: readonly (readonly Heat[])[]): Row[] =>
  (format === 'knockout' ? knockoutTable : championshipTable)(players, rounds);
