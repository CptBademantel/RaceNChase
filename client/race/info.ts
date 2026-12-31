import type { Build } from '../../shared/garage.ts';
import type { RaceView } from '../../shared/protocol.ts';
import { isOver, speedOf, type Car, type RaceState } from '../../shared/rules/race.ts';
import type { Standings } from '../../shared/rules/standings.ts';
import { changeText, ratingText } from '../account.ts';
import { aiLabel } from '../ai.ts';
import { page, state } from '../app.ts';
import { GHOST_COLOR, penStyle } from '../board.ts';
import { Clocks, timeName } from '../clock.ts';
import { el, plural } from '../dom.ts';
import { buildText } from '../upgrades.ts';

/** The clocks of all cars on the screen. */
export const clocks = new Clocks();

/** The blank keeps its line, so the board never moves under a player when somebody comes to watch. */
const watcherText = (watchers: number): string => (watchers === 0 ? '\u00a0' : `${watchers} watching`);

/** Changes only the number, so that spectators who come and go never disturb a player who is about to move. */
export function updateWatchers(code: string, watchers: number): void {
  if (state.race?.code !== code) return;
  state.race = { ...state.race, watchers };
  const shown = page.querySelector('.watchers');
  if (shown) shown.textContent = watcherText(watchers);
}

const buildLine = (build: Build): HTMLElement => el('span', { className: 'hint later build', textContent: buildText(build), title: buildText(build) });

function ghostCard(view: RaceView, car: Car, place: number, progress: number): HTMLElement {
  const name = `${view.ghost!.name}, best run`;
  const percent = Math.floor(progress * 100);
  const status = car.finishedPast !== null ? 'Finished' : car.missing > 0 ? `Misses ${plural(car.missing, 'turn')}` : `Lap ${Math.min(Math.max(car.laps + 1, 1), view.laps)} of ${view.laps}`;
  const stat = (label: string, value: number | string, className = 'stat later'): HTMLElement => el('span', { className }, `${label} `, el('b', { textContent: String(value) }));
  return el('li', { className: 'car-card is-ghost', style: penStyle(GHOST_COLOR) },
    el('div', { className: 'car-name' },
      el('span', { className: 'place', textContent: `${place}.` }),
      el('span', { className: 'pen', textContent: '★' }),
      el('strong', { textContent: name, title: name })),
    view.ghost!.run.build ? buildLine(view.ghost!.run.build) : null,
    el('div', { className: 'car-stats' },
      el('span', { className: 'hint', textContent: status }),
      stat('Speed', speedOf(car.vel), 'stat'), stat('Turns', car.turns), stat('Done', `${percent}%`)),
    el('div', { className: 'progress', ariaHidden: 'true' }, el('div', { style: `width:${percent}%` })));
}

/** The bar above the board: the race itself, then every car in the order they are running. */
export function raceInfo(view: RaceView, state: RaceState, standings: Standings, ghost: Car | null): HTMLElement {
  const cars = ghost ? [...state.cars, ghost] : state.cars;
  const cards = standings.of({ ...state, cars }).map(({ player, place, progress }) => {
    if (!view.seats[player]) return ghostCard(view, ghost!, place, progress);
    const car = state.cars[player]!;
    const seat = view.seats[player]!;
    const lap = Math.min(Math.max(car.laps + 1, 1), view.laps);
    const status = seat.out ? 'DNF' : car.finishedPast !== null ? 'Finished' : car.missing > 0 ? `Misses ${plural(car.missing, 'turn')}` : `Lap ${lap} of ${view.laps}`;
    const percent = Math.floor(progress * 100);
    const stat = (label: string, value: string, className = 'stat'): HTMLElement => el('span', { className }, `${label} `, el('b', { textContent: value }));
    const active = isOver(state) ? state.winners.includes(player) : player === state.current;
    return el('li', { className: active ? 'car-card active' : 'car-card', style: penStyle(seat.color) },
      el('div', { className: 'car-name' },
        el('span', { className: 'place', textContent: `${place}.` }),
        el('span', { className: 'pen', textContent: String(player + 1) }),
        el('strong', { textContent: seat.name, title: seat.build ? `${seat.name}, ${buildText(seat.build)}` : seat.name }),
        seat.ai && el('span', { className: 'hint ai-label', title: aiLabel(seat.ai) }, el('span', { className: 'ai-level', textContent: `${seat.ai} ` }), 'AI'),
        clocks.face(view, player, state.current)),
      seat.build && buildLine(seat.build),
      el('div', { className: 'car-stats' },
        el('span', { className: 'hint', textContent: !seat.connected ? `${status}, disconnected` : seat.outIn !== null ? `${status}, away` : status }),
        stat('Speed', String(speedOf(car.vel))), stat('Turns', String(car.turns), 'stat later'), stat('Done', `${percent}%`, 'stat later'), !view.solo && stat('Wins', String(seat.wins), 'stat later'),
        seat.rating && stat('Rating', ratingText(seat.rating) + (seat.ratingChange === null ? '' : ` (${changeText(seat.ratingChange)})`), 'stat later')),
      el('div', { className: 'progress', ariaHidden: 'true' }, el('div', { style: `width:${percent}%` })));
  });
  return el('header', { className: isOver(state) ? 'info over' : 'info' },
    el('div', { className: 'race-facts' },
      el('strong', { textContent: view.track.name }),
      el('span', { className: 'hint', textContent: view.tournament ? `${view.tournament.name}, round ${view.tournament.round}` : `Race ${view.raceNumber}, round ${state.round}` }),
      el('span', { className: 'hint', textContent: `${plural(view.laps, 'lap')}, ${view.time === 'none' ? '' : `${timeName(view.time)}, `}${view.rated ? 'rated, ' : ''}code ${view.code}` }),
      el('span', { className: 'hint watchers', textContent: watcherText(view.watchers) })),
    el('ol', { className: 'cars' }, ...cards));
}
