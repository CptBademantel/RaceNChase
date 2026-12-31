import type { RaceRecord } from '../store.ts';
import { playsIn } from './seats.ts';

/** What the host has chosen. It decides who has a race in their list, and who may look once it runs. */
export function maySee(race: RaceRecord, token: string, friends: ReadonlySet<string>): boolean {
  if (playsIn(race, token)) return true;
  if (race.watch === 'friends') return race.seats.some((s) => s.owner !== null && friends.has(s.owner));
  return race.watch !== 'nobody';
}

/**
 * A lobby is open to everyone who has its code or link, since they could still join it. After that the host's choice decides who may look.
 * `friends` are the owners that the one who asks is friends with.
 */
export function mayWatch(race: RaceRecord, token: string, friends: ReadonlySet<string>): boolean {
  return race.status === 'lobby' || maySee(race, token, friends);
}
