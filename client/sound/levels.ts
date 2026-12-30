import type { Sound } from '../../shared/protocol.ts';

// How loud the effects and the music are in this browser.

const KEY = 'race-n-chase-sound';

/** Loud enough to notice, with the music well behind the effects. */
const DEFAULTS: Sound = { effects: { volume: 80, on: true }, music: { volume: 60, on: true } };

/** The levels that were chosen in this browser, or null when nobody has chosen any. */
export function storedSound(): Sound | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Sound | null;
    const fits = [saved?.effects, saved?.music].every((l) => typeof l?.on === 'boolean' && l.volume >= 0 && l.volume <= 100);
    return fits ? saved : null;
  } catch {
    return null;
  }
}

export const saveSound = (sound: Sound): void => localStorage.setItem(KEY, JSON.stringify(sound));

export const currentSound = (): Sound => storedSound() ?? DEFAULTS;

/** What to multiply a sound with. Ears hear steps in loudness, so half the volume is a quarter of the strength. */
export const gainOf = ({ volume, on }: Sound['music']): number => (on ? (volume / 100) ** 2 : 0);
