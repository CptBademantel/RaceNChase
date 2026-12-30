import type { Rival, ServerMessage } from '../../shared/protocol.ts';
import { account, send } from '../app.ts';
import { el } from '../dom.ts';
import { bestRunRows } from '../ghost.ts';
import { choice } from './choice.ts';

const bestRunList = el('div', { className: 'race-list' });
/** Starts a race of one car with what is picked on the home page. */
let raceAgainst: (rival: Rival) => void = () => {};

export function askForBestRuns(): void {
  if (choice.track) send({ type: 'bestRuns', trackId: choice.track, laps: choice.laps, zones: choice.zones });
}

export function showBestRuns({ trackId, laps, zones, runs }: Extract<ServerMessage, { type: 'bestRuns' }>): void {
  // The player may have picked something else in the meantime.
  if (trackId !== choice.track || laps !== choice.laps || zones.join() !== choice.zones.join()) return;
  bestRunList.replaceChildren(...bestRunRows(runs, account.me !== null, raceAgainst));
}

/** The part of the form with best runs to race against. `name` tells who drives. */
export function bestRunSection(name: () => string): HTMLElement {
  raceAgainst = (against) => send({ type: 'solo', trackId: choice.track, laps: choice.laps, time: choice.time, zones: choice.zones, name: name(), against });
  return el('section', { className: 'best-runs' },
    el('h2', { textContent: 'Or race a best run' }),
    el('p', { className: 'hint', textContent: 'Drive alone against the ghost of a saved run, with the track, laps, zones and time picked above. The fewest turns win.' }),
    bestRunList);
}
