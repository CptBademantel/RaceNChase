import type { RaceView } from '../../shared/protocol.ts';
import type { RaceState } from '../../shared/rules/race.ts';
import { state } from '../app.ts';
import { cuesOf } from './cues.ts';
import { playCues, startSound } from './player.ts';

// Listens to the race on the screen.

startSound(() => state.race?.status === 'racing');

/** Call before a race from the server is shown, and what it returns afterwards. */
export function listen(): (view: RaceView) => void {
  const before: { view: RaceView | null; state: RaceState | null } = { view: state.race, state: state.raceState };
  return (view) => {
    if (state.raceState) playCues(cuesOf(before, { view, state: state.raceState }));
  };
}
