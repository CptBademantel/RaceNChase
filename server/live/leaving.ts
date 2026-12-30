import { missingPlayers } from '../races/leaving.ts';
import type { RaceRecord } from '../store.ts';
import type { Live } from './live.ts';

/** Notices when players leave a running race, and takes them out of it when they stay away. */
export interface LeavingScreens {
  /** Call after every change to a race and whenever a device comes or goes. */
  readonly checkPlayers: (race: RaceRecord) => void;
  /** Milliseconds until a player who has left is out, or null for everyone else. */
  readonly outIn: (race: RaceRecord) => (owner: string) => number | null;
  readonly stopLeaving: () => void;
}

export function leavingScreens(live: Live): LeavingScreens {
  /** Who is missing, by race and then by owner. Only in memory, so a restart costs nobody their race. */
  const missing = new Map<string, Map<string, { timer: NodeJS.Timeout; end: number }>>();

  const missingFrom = (race: RaceRecord): string[] =>
    missingPlayers(race, (owner) => [...live.clients].some((c) => c.token === owner && c.code === race.code));

  const dropOut = async (code: string, owner: string): Promise<void> => {
    missing.get(code)?.delete(owner);
    const race = await live.store.races.find(code);
    // They may have come back in the last moment.
    if (race && missingFrom(race).includes(owner)) await live.update(await live.races.dropOut(code, owner));
  };

  const checkPlayers = (race: RaceRecord): void => {
    const now = missingFrom(race);
    const known = missing.get(race.code) ?? new Map<string, { timer: NodeJS.Timeout; end: number }>();
    for (const [owner, { timer }] of known) {
      if (now.includes(owner)) continue;
      clearTimeout(timer);
      known.delete(owner);
    }
    for (const owner of now) {
      if (known.has(owner)) continue;
      const timer = setTimeout(() => void live.inTurn(() => dropOut(race.code, owner)).catch(live.report), live.comeBackTime);
      known.set(owner, { timer, end: performance.now() + live.comeBackTime });
    }
    if (known.size > 0) missing.set(race.code, known);
    else missing.delete(race.code);
  };

  const outIn = (race: RaceRecord) => (owner: string): number | null => {
    const entry = missing.get(race.code)?.get(owner);
    return entry ? Math.max(0, entry.end - performance.now()) : null;
  };

  const stopLeaving = (): void => {
    for (const race of missing.values()) for (const { timer } of race.values()) clearTimeout(timer);
  };

  return { checkPlayers, outIn, stopLeaving };
}
