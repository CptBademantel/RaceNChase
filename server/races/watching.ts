import type { RaceRecord } from '../store.ts';
import { playsIn } from './seats.ts';

/**
 * A lobby is open to everyone who could still join it. After that the host's choice decides who may look.
 * `friends` are the owners that the one who asks is friends with.
 */
export function mayWatch(race: RaceRecord, token: string, friends: ReadonlySet<string>): boolean {
  if (race.status === 'lobby' || playsIn(race, token)) return true;
  if (race.watch === 'friends') return race.seats.some((s) => s.owner !== null && friends.has(s.owner));
  return race.watch !== 'nobody';
}
