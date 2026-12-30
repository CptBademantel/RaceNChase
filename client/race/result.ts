import type { RaceView } from '../../shared/protocol.ts';
import type { RaceState } from '../../shared/rules/race.ts';
import { changeText, ratingText } from '../account.ts';
import { page, send, state } from '../app.ts';
import { penStyle } from '../board.ts';
import { el } from '../dom.ts';
import { garageButton } from '../garage.ts';
import { newBests } from '../ghost.ts';
import { showLobby } from '../lobby/lobby.ts';
import { goHome } from '../navigation.ts';
import { headline } from './headline.ts';

// The window at the end of a race, with the ways to go on. It is part of the page, so it goes away with it.

/** Leaves time to see the last move, and keeps a click meant for the board from landing on a button. */
const PAUSE = 1000;

let timer = 0;
let shown: { readonly dialog: HTMLDialogElement; readonly choices: string } | null = null;
/** The race whose lobby this device has asked for. */
let askedFor: string | null = null;

const isYours = (view: RaceView): boolean => view.seats.some((s) => s.yours);

/** Whether a race that was running on this screen is over now. An old result that somebody opens is not news. */
export const hasJustEnded = (before: RaceView | null, now: RaceView): boolean =>
  before?.code === now.code && before.raceNumber === now.raceNumber && before.status === 'racing' && now.status === 'over';

/**
 * Keeps the result on the screen when another player goes to the lobby, until this one wants to go too.
 * Returns false when the lobby is to be shown now.
 */
export function keepResult(lobby: RaceView): boolean {
  const { race } = state;
  const isAsked = askedFor === lobby.code;
  // More news about the finished race can come before the answer.
  if (lobby.status !== 'over') askedFor = null;
  if (isAsked || lobby.status !== 'lobby' || race?.code !== lobby.code || race.status !== 'over') return false;
  state.nextLobby = lobby;
  // The finished race is gone on the server, so nothing can be done with it any more.
  state.race = { ...race, youHost: false, canUndo: false };
  return true;
}

function goToLobby(): void {
  const { race, nextLobby } = state;
  if (nextLobby) {
    state.race = nextLobby;
    state.nextLobby = null;
    showLobby(nextLobby);
  } else if (race && send({ type: 'backToLobby' })) askedFor = race.code;
}

interface Choice {
  readonly text: string;
  readonly go: () => void;
}

export const rematchChoice = (view: RaceView): Choice | null =>
  view.status === 'over' && view.youHost ? { text: view.solo ? 'Race again' : 'Rematch', go: () => void send({ type: 'rematch' }) } : null;

/** Spectators can only follow the players to a lobby that is already there. */
export const lobbyChoice = (view: RaceView): Choice | null =>
  view.status === 'over' && !view.solo && !view.tournament && (isYours(view) || state.nextLobby) ? { text: 'Lobby', go: goToLobby } : null;

function choicesOf(view: RaceView): Choice[] {
  const cup = view.tournament;
  return [
    rematchChoice(view),
    lobbyChoice(view),
    cup && { text: 'Tournament', go: () => void send({ type: 'open', code: cup.code }) },
    { text: 'Main screen', go: goHome },
  ].filter((c) => c !== null);
}

const namesOf = (choices: readonly Choice[]): string => choices.map((c) => c.text).join();

/** Opens the window. */
export function showResult(view: RaceView, race: RaceState): void {
  closeResult();
  const { title, detail } = headline(view, race);
  const choices = choicesOf(view);
  // The heading gets the focus, or else Enter in a half-written chat message could press the first button.
  const heading = el('h1', { id: 'result-title', textContent: title, tabIndex: -1, autofocus: true });
  const board = el('button', { type: 'button', className: 'quiet', textContent: 'Look at the board' });
  board.onclick = closeResult;
  const dialog = el('dialog', { className: 'result', style: penStyle(view.seats[race.winners[0] ?? 0]!.color) },
    heading,
    el('p', { textContent: detail }),
    ...view.seats.filter((s) => s.yours && s.rating && s.ratingChange !== null).map((s) => el('p', { textContent: `${s.name}'s rating: ${ratingText(s.rating!)} (${changeText(s.ratingChange!)})` })),
    ...newBests(view).map((textContent) => el('p', { textContent })),
    ...view.unlocks.map(({ seat, names }) => el('p', { className: 'unlocked', textContent: `${view.seats[seat]!.name} unlocked: ${names.join(', ')}` })),
    view.unlocks.some(({ seat }) => view.seats[seat]!.yours) && garageButton('Open garage'),
    el('div', { className: 'result-choices' }, ...choices.map(({ text, go }, i) => {
      const button = el('button', { type: 'button', className: i === 0 ? 'primary' : '', textContent: text });
      button.onclick = () => {
        closeResult();
        go();
      };
      return button;
    })),
    board);
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.onclose = () => dialog.remove();
  page.append(dialog);
  dialog.showModal();
  shown = { dialog, choices: namesOf(choices) };
}

export function closeResult(): void {
  clearTimeout(timer);
  shown?.dialog.close();
  shown = null;
}

/** Opens the window in a moment, unless something else is on the screen by then. */
export function announceResult({ code, raceNumber }: RaceView): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const { race, raceState } = state;
    if (race?.code === code && race.raceNumber === raceNumber && race.status === 'over' && raceState) showResult(race, raceState);
  }, PAUSE);
}

/** Call when a race is drawn again: closes the window when the race goes on, and brings its buttons up to date. */
export function updateResult(view: RaceView, race: RaceState): void {
  if (view.status !== 'over') closeResult();
  else if (shown?.dialog.isConnected && shown.choices !== namesOf(choicesOf(view))) showResult(view, race);
}
