import { createHash } from 'node:crypto';
import type { BestRunView } from '../shared/protocol.ts';
import type { Point } from '../shared/rules/geometry.ts';
import type { RaceState } from '../shared/rules/race.ts';
import { compareRuns, runOf } from '../shared/rules/run.ts';
import type { Track } from '../shared/rules/track.ts';
import { RULES_VERSION } from '../shared/rules/version.ts';
import { accountOf, ownerKey } from './accounts.ts';
import type { AccountRecord, RaceRecord, RunRecord, Store } from './store.ts';

/**
 * Runs can be compared when this is the same: the drawing of the track with the zones that
 * were switched on, the laps, the rules and whether cars drove differently. A track that is changed later starts without best runs.
 */
export function courseKey(track: Track, laps: number, traits = false): string {
  const pair = (p: Point): number[] => [p.x, p.y];
  const { width, height, outer, inner, line, forward, starts, zones = [] } = track;
  const course = [
    laps, width, height, outer.map(pair), inner.map(pair), line.map(pair), pair(forward), starts.map(pair),
    zones.map((z) => [z.kind, z.area.map(pair), z.kind === 'turbo' ? pair(z.push) : null]),
    // Left out for the first version, which was not counted yet.
    ...(RULES_VERSION > 1 ? [RULES_VERSION] : []),
    ...(traits ? ['traits'] : []),
  ];
  return createHash('sha256').update(JSON.stringify(course)).digest('hex');
}

export async function bestRun(store: Store, owner: string, track: Track, laps: number, traits = false): Promise<RunRecord | null> {
  return (await store.runs.of([owner], courseKey(track, laps, traits)))[0] ?? null;
}

/** The best runs somebody can race against: their own first, then those of friends from the best down. */
export async function bestRuns(store: Store, owner: string, friends: readonly AccountRecord[], track: Track, laps: number, traits = false): Promise<BestRunView[]> {
  const runs = await store.runs.of([owner, ...friends.map((f) => ownerKey(f.id))], courseKey(track, laps, traits));
  return runs
    .sort((a, b) => Number(b.owner === owner) - Number(a.owner === owner) || compareRuns(a, b))
    .map((run) => ({ name: run.name, yours: run.owner === owner, turns: run.turns, build: run.run.build ?? null }));
}

/**
 * Keeps the runs of a finished race that beat the best one of their owner so far. Other cars can only
 * have been in the way, so a run counts whoever else was racing. Guests who share the screen of an
 * account are left out, since the run would pass for one of the account.
 */
export async function saveBestRuns(store: Store, race: RaceRecord, state: RaceState): Promise<NonNullable<RaceRecord['bests']>> {
  const course = courseKey(race.track, race.laps, race.cars !== undefined);
  const finished = race.seats.flatMap(({ owner, account, name, build, traits }, seat) => {
    const car = state.cars[seat]!;
    if (owner === null || car.finishedPast === null || (accountOf(owner) !== null && account === undefined)) return [];
    return [{ seat, owner, name, turns: car.turns, past: car.finishedPast, run: runOf(car, { ...(traits && { traits }), ...(build && { build }) }) }];
  });
  const bests = [];
  // The best comes first, so two people at one device do not both get a record.
  for (const { seat, ...run } of finished.sort(compareRuns)) {
    const before = (await store.runs.of([run.owner], course))[0];
    if (before && compareRuns(run, before) >= 0) continue;
    await store.runs.save(run, course);
    bests.push({ seat, turns: run.turns, before: before?.turns ?? null });
  }
  return bests;
}
