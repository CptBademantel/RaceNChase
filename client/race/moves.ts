import type { RaceView } from '../../shared/protocol.ts';
import { ACCELS, isOver, moveOptions, movesLater, type Accel, type RaceState } from '../../shared/rules/race.ts';
import { send, state } from '../app.ts';
import { el, isForWindow } from '../dom.ts';

/**
 * The car this device can plan a move for while it waits, or null. People who share a screen
 * cannot plan ahead: the others would see it, and the next click belongs to somebody else.
 */
export function plannerOf(view: RaceView, state: RaceState): number | null {
  const mine = view.seats.flatMap((s, i) => (s.yours ? [i] : []));
  return mine.length === 1 && view.waiting === null && !view.seats[mine[0]!]!.out && movesLater(state, mine[0]!) ? mine[0]! : null;
}

/** The car that a pick on this device steers now: the one that is up, or the one that plans ahead. */
export const moverOf = (view: RaceView, state: RaceState): number | null =>
  !isOver(state) && view.waiting === null && view.seats[state.current]!.yours ? state.current : plannerOf(view, state);

/** The second click of a double click must not plan or cancel anything. */
const DOUBLE_CLICK = 250;
let lastPick = 0;

export function pick(accel: Accel): void {
  const { race, raceState } = state;
  if (state.waiting || !race || !raceState) return;
  const mover = moverOf(race, raceState);
  if (mover === null) return;
  const now = performance.now();
  if (mover === raceState.current) {
    state.waiting = send({ type: 'move', turn: race.moves.length, accel });
  } else if (now - lastPick > DOUBLE_CLICK) {
    const { premove } = race.seats[mover]!;
    const cancel = premove !== null && premove.x === accel.x && premove.y === accel.y;
    send({ type: 'premove', step: raceState.cars[mover]!.path.length, accel: cancel ? null : accel });
  }
  lastPick = now;
}

const ARROWS = ['↖', '↑', '↗', '←', '•', '→', '↙', '↓', '↘'];
const PUSHES = ['up and left', 'up', 'up and right', 'left', 'keep speed', 'right', 'down and left', 'down', 'down and right'];

/**
 * The choices as buttons, up to nine. The points on the board are too small for
 * fingers on a phone, and at high speed they can lie beyond the edge of the paper.
 */
export function movePad(view: RaceView, state: RaceState, mover: number | null): HTMLElement {
  const options = mover === null ? [] : moveOptions(state, mover);
  const later = mover !== state.current;
  const premove = mover === null ? null : view.seats[mover]!.premove;
  return el('div', { className: 'pad', role: 'group', ariaLabel: 'Change your speed' }, ...ARROWS.map((arrow, i) => {
    const option = options.find((o) => ACCELS.indexOf(o.accel) === i);
    const note = option?.kind === 'crash' ? ', hits a wall' : option?.kind === 'blocked' ? ', blocked by a car' : '';
    const chosen = option !== undefined && premove !== null && premove.x === option.accel.x && premove.y === option.accel.y;
    const button = el('button', { type: 'button', textContent: arrow, className: `${option?.kind ?? ''}${later ? ' later' : ''}`, disabled: !option || (option.kind === 'blocked' && !later), ariaLabel: PUSHES[i]! + note, title: PUSHES[i]! + note });
    if (later) button.setAttribute('aria-pressed', String(chosen));
    if (option) button.onclick = () => pick(option.accel);
    return button;
  }));
}

window.addEventListener('keydown', (event) => {
  if (isForWindow(event)) return;
  const { race, raceState } = state;
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || !raceState || isOver(raceState)) return;
  if (!race || !/^[1-9]$/.test(event.key)) return;
  const mover = moverOf(race, raceState);
  if (mover === null) return;
  const key = Number(event.key) - 1;
  const accel = { x: (key % 3) - 1, y: 1 - Math.floor(key / 3) };
  const option = moveOptions(raceState, mover).find((o) => o.accel.x === accel.x && o.accel.y === accel.y);
  if (option && (option.kind !== 'blocked' || mover !== raceState.current)) pick(accel);
});
