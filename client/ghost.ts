import type { BestRunView, RaceView, Rival } from '../shared/protocol.ts';
import type { Car, RaceState } from '../shared/rules/race.ts';
import { compareRuns, ghostCar } from '../shared/rules/run.ts';
import { el } from './dom.ts';
import { buildText } from './upgrades.ts';

const turnsText = (n: number): string => `${n} ${n === 1 ? 'turn' : 'turns'}`;

/** "2 turns fewer than", or how else one number of turns compares to another. */
function difference(turns: number, other: number): string {
  if (turns === other) return 'as many turns as';
  return `${turnsText(Math.abs(turns - other))} ${turns < other ? 'fewer' : 'more'} than`;
}

/** The ghost of a race: where it was after as many turns as the player has made. */
export function ghostNow(view: RaceView, state: RaceState): Car | null {
  return view.ghost && ghostCar(view.track, view.ghost.run, state.cars[0]!.turns);
}

/** The list of best runs on the start page, each with a button to race it. */
export function bestRunRows(runs: readonly BestRunView[], hasAccount: boolean, race: (rival: Rival) => void): HTMLElement[] {
  const rows = runs.map((run) => {
    const start = el('button', { type: 'button', textContent: 'Race this run', ariaLabel: `Race the best run of ${run.name}` });
    start.onclick = () => race(run.yours ? 'own' : { friend: run.name });
    return el('div', { className: 'race-row' },
      el('div', {},
        el('strong', { textContent: run.name }),
        el('span', { className: 'hint', textContent: `${turnsText(run.turns)}${!run.yours ? '' : hasAccount ? ', your best' : ', the best on this device'}${run.build ? `, ${buildText(run.build)}` : ''}` })),
      start);
  });
  const alone = el('button', { type: 'button', textContent: 'Drive alone' });
  alone.onclick = () => race('nobody');
  return [
    ...(rows.length > 0 ? rows : [el('p', { className: 'hint', textContent: `No best run here yet. Finish any race with these settings or drive alone to set one.${hasAccount ? '' : ' Log in to see those of your friends.'}` })]),
    el('div', { className: 'drive-alone' }, alone),
  ];
}

/** What the headline says when a race of one car is over. */
export function soloResult(view: RaceView, state: RaceState): { title: string; detail: string } {
  const { name } = view.seats[0]!;
  const { turns, finishedPast } = state.cars[0]!;
  const time = `Finished in ${turnsText(turns)}`;
  if (!view.ghost) return { title: `${name} is done`, detail: `${time}.` };
  const ghost = ghostCar(view.track, view.ghost.run);
  const lead = compareRuns({ turns, past: finishedPast! }, { turns: ghost.turns, past: ghost.finishedPast! });
  const past = turns !== ghost.turns || lead === 0 ? '' : lead < 0 ? ', but farther past the line' : ', but not as far past the line';
  return {
    title: lead < 0 ? `${name} beats the ghost` : lead > 0 ? 'The ghost wins' : 'Level with the ghost',
    detail: `${time}, ${difference(turns, ghost.turns)} the ghost${past}.`,
  };
}

/** One line for each car that finished a race with a new best run. */
export function newBests(view: RaceView): string[] {
  return view.bests.map(({ seat, turns, before }) => {
    const { name } = view.seats[seat]!;
    if (before === null) return `First best run saved for ${name}: ${turnsText(turns)}.`;
    return `New best run for ${name}: ${turnsText(turns)}, ${difference(turns, before)} before${turns === before ? ', but farther past the line' : ''}.`;
  });
}
