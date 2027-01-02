import type { RaceView } from '../../shared/protocol.ts';
import { isOver, type RaceState } from '../../shared/rules/race.ts';
import { RaceReplay } from '../../shared/rules/replay.ts';
import { Standings, winnersWithout } from '../../shared/rules/standings.ts';
import { account, page, send, state as screen } from '../app.ts';
import { Board, penStyle } from '../board.ts';
import { ageOf, countdown } from '../clock.ts';
import { el, sureButton } from '../dom.ts';
import { ghostNow, newBests } from '../ghost.ts';
import { reportNames } from '../reports.ts';
import { updateBuild } from '../upgrades.ts';
import { updateSetup } from '../lobby/setup.ts';
import { goHome } from '../navigation.ts';
import { showWithChat, updateChat } from './chat.ts';
import { describe, headline } from './headline.ts';
import { clocks, raceInfo } from './info.ts';
import { missingLines } from './leaving.ts';
import { movePad, moverOf, pick } from './moves.ts';
import { lobbyChoice, rematchChoice, showResult, updateResult } from './result.ts';

/** The car this device moves now or next, or null for somebody who only watches. */
function carToFollow(view: RaceView, state: RaceState): number | null {
  if (isOver(state)) return null;
  const order = view.seats.map((_, i) => (state.current + i) % view.seats.length);
  return order.find((i) => view.seats[i]!.yours && !view.seats[i]!.out && state.cars[i]!.finishedPast === null) ?? null;
}

/** The car that a click on "Give up" takes out. With several cars on this device it is the one that is up. */
function carToGiveUp(view: RaceView, state: RaceState): number | null {
  if (isOver(state) || view.solo || view.tournament) return null;
  const own = view.seats.flatMap((s, i) => (s.yours && !s.out && state.cars[i]!.finishedPast === null ? [i] : []));
  return own.length === 1 ? own[0]! : (own.find((i) => i === state.current) ?? null);
}

const replay = new RaceReplay();

export function showRace(view: RaceView): void {
  updateBuild(view);
  updateSetup(view);
  const { state: played } = replay.of({ track: view.track, laps: view.laps, players: view.seats.length, firstStart: view.firstStart, ...(view.cars !== 'same' && { traits: view.seats.map((s) => s.traits ?? {}) }) }, view.moves);
  // The track can change in the lobby between two races with the same code, while this screen still shows the result of the first.
  const course = JSON.stringify([view.code, view.track]);
  if (screen.board?.course !== course) screen.board = { course, board: new Board(view.track), standings: new Standings(view.track) };
  const { board, standings } = screen.board;
  const state = { ...played, winners: view.walkover ?? winnersWithout((i) => view.seats[i]!.out, played, () => standings) };
  const ghost = ghostNow(view, state);
  screen.raceState = state;
  // Nobody wants the board to jump in the middle of a race. The number in the header still tells about invites.
  account.hideInvites(() => !isOver(state));
  const myTurn = !isOver(state) && view.waiting === null && view.seats[state.current]!.yours;
  const colors = view.seats.map((s) => s.color);
  const mover = moverOf(view, state);
  board.render(state, { colors, looks: view.seats.map((s) => s.look), mover, planned: mover === null ? null : view.seats[mover]!.premove, onPick: pick, ghost, follow: carToFollow(view, state) });
  clocks.reset(view);

  const { title, detail } = headline(view, state);
  document.title = myTurn ? `Your turn: ${view.seats[state.current]!.name}` : `Race ${view.code}`;

  const undoButton = (textContent: string): HTMLButtonElement => {
    const button = el('button', { type: 'button', textContent, disabled: !view.canUndo });
    button.onclick = () => send({ type: 'undo', turn: view.moves.length });
    return button;
  };
  // The same as in the window at the end, for those who have closed it.
  const goOnButtons = [rematchChoice(view), lobbyChoice(view)].filter((c) => c !== null).map(({ text, go }, i) => {
    const button = el('button', { type: 'button', className: i === 0 ? 'primary' : '', textContent: text });
    button.onclick = go;
    return button;
  });
  const goOnButton = (): HTMLButtonElement => {
    const button = el('button', { type: 'button', className: 'primary', textContent: 'Continue' });
    button.onclick = () => showResult(view, state);
    return button;
  };
  const quitter = carToGiveUp(view, state);
  const giveUpButton = (): HTMLButtonElement => {
    const button = sureButton('Give up', 'Really give up?', () => send({ type: 'giveUp', seat: quitter! }));
    if (view.seats.filter((s) => s.yours).length > 1) button.title = `Take ${view.seats[quitter!]!.name} out of the race`;
    return button;
  };
  const homeButton = (): HTMLButtonElement => {
    const cup = view.tournament;
    const button = el('button', { type: 'button', className: cup && isOver(state) ? 'primary' : 'quiet', textContent: cup ? 'Tournament' : 'All races' });
    button.onclick = () => (cup ? send({ type: 'open', code: cup.code }) : goHome());
    return button;
  };

  const color = colors[isOver(state) ? state.winners[0]! : state.current]!;
  const expired = isOver(state) ? [] : (view.clock?.expired ?? []);
  const paused = view.clock !== null && !view.clock.running && view.waiting === null && !isOver(state) && !view.seats[state.current]!.ai;
  const watching = !view.seats.some((s) => s.yours);
  // A phone hides the arrows, the hint and this row, and shows the buttons that do something now next to the headline.
  // There is only room for the most useful one. The name of the game in the header also leads back to all races.
  const phoneButtons = [isOver(state) && goOnButton(), view.canUndo && undoButton('Undo')].filter((b) => b !== false);
  const side = el('aside', { className: 'side' },
    el('div', { className: 'headline', style: penStyle(color) },
      board.map,
      el('div', { className: 'headline-text', role: 'status' }, el('h1', { textContent: title }), el('p', { textContent: detail })),
      !isOver(state) && view.waiting === null && clocks.face(view, state.current, state.current),
      el('div', { className: 'phone-buttons' }, ...(phoneButtons.length > 0 ? phoneButtons : [quitter !== null ? giveUpButton() : homeButton()]))),
    !watching && !isOver(state) && movePad(view, state, mover),
    el('div', { className: 'log' }, el('p', { className: 'phone-detail', textContent: detail }), 
      view.waiting !== null && countdown(view.waiting - ageOf(view), (time) => `Missing players have ${time} left.`),
      ...view.seats.filter((s) => s.out).map((s) => el('p', { textContent: `${s.name} is out of the race.` })),
      ...(isOver(state) ? [] : missingLines(view)),
      ...expired.map((i) => el('p', { textContent: `${view.seats[i]!.name} ran out of time, so the car moved by itself.` })),
      paused && el('p', { textContent: 'The clock is paused until somebody moves.' }),
      ...newBests(view).map((textContent) => el('p', { textContent })),
      ...state.events.map((e) => el('p', { textContent: describe(view, e) }))),
    el('div', { className: 'buttons' }, ...goOnButtons, !watching && !view.clock && undoButton('Undo last move'), quitter !== null && giveUpButton(), homeButton(), !view.solo && account.me !== null && (watching || isOver(state)) && reportNames(view.code, send)),
    el('p', { className: 'hint', textContent: watching ? `You are watching race ${view.code}. Scroll on the board to zoom and drag to move it.` : `Pick a point on the board, use the arrows, or press 1 to 9 as on a number pad.${view.seats.some((s) => s.yours && s.traits?.brakeFrom) ? ' Press 0 to brake by two.' : ''} Arrows change your speed: the dot keeps it as it is. Scroll on the board to zoom, drag to move it, or click the small map to go to your car and back.` }));

  page.className = 'page race live';
  const info = raceInfo(view, state, standings, ghost);
  if (board.element.isConnected) {
    page.querySelector('.info')!.replaceWith(info);
    page.querySelector('.side')!.replaceWith(side);
    updateChat();
  } else showWithChat(view, info, board.element, side);
  updateResult(view, state);
}
