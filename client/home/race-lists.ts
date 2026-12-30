import type { RaceSummary, TournamentSummary } from '../../shared/protocol.ts';
import { send } from '../app.ts';
import { timeName } from '../clock.ts';
import { el, plural } from '../dom.ts';
import { openNewTournament } from '../tournament-page.ts';
import { tournamentRows } from '../tournament.ts';

const raceList = el('div', { className: 'race-list' });
const tournamentList = el('div', { className: 'race-list' });
const watchList = el('div', { className: 'race-list' });

export function updateRaceList(races: readonly RaceSummary[]): void {
  const status = (r: RaceSummary): string => {
    if (r.status === 'racing') return r.yours ? 'Continue' : 'Watch';
    if (r.status === 'over') return 'Result';
    return r.yours ? 'Back to lobby' : r.full ? 'Full' : 'Join';
  };
  const show = (list: HTMLElement, shown: readonly RaceSummary[], empty: string): void => list.replaceChildren(
    ...(shown.length === 0
      ? [el('p', { className: 'hint', textContent: empty })]
      : shown.map((r) => {
          const button = el('button', { type: 'button', textContent: status(r), className: r.status === 'lobby' && !r.yours && !r.full ? 'primary' : '' });
          button.onclick = () => send({ type: 'open', code: r.code });
          return el('div', { className: 'race-row' },
            el('div', {},
              el('strong', { textContent: r.players.join(', ') }),
              el('span', { className: 'hint', textContent: `${r.trackName}, ${plural(r.laps, 'lap')}, ${r.time === 'none' ? '' : `${timeName(r.time)}, `}code ${r.code}` })),
            button);
        })),
  );
  const toWatch = (r: RaceSummary): boolean => r.live && !r.yours;
  show(raceList, races.filter((r) => !toWatch(r)), 'No open races. Create one, and it shows up here on every device.');
  show(watchList, races.filter(toWatch), 'Nobody else is racing right now.');
}

export function updateTournamentList(tournaments: readonly TournamentSummary[]): void {
  tournamentList.replaceChildren(...tournamentRows(tournaments, (code) => send({ type: 'open', code })));
}

/** Everything on this server that can be opened, and the box for a code. */
export function raceListPanel(): HTMLElement {
  const code = el('input', { id: 'code', maxLength: 4, required: true, autocomplete: 'off', className: 'code-input' });
  const joinForm = el('form', { className: 'field' }, el('label', { htmlFor: 'code', textContent: 'Code' }), code, el('button', { type: 'submit', textContent: 'Open' }));
  joinForm.onsubmit = (event) => {
    event.preventDefault();
    send({ type: 'open', code: code.value.trim() });
  };
  const newTournament = el('button', { type: 'button', textContent: 'New tournament' });
  newTournament.onclick = openNewTournament;
  return el('section', { className: 'panel' }, el('h1', { textContent: 'Races on this server' }), raceList, el('h2', { textContent: 'Watch live' }), watchList, joinForm,
    el('h1', { textContent: 'Tournaments' }), tournamentList, el('div', {}, newTournament));
}
