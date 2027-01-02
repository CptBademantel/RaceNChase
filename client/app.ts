import type { ClientMessage, RaceView, ServerMessage, TournamentView, TrackView } from '../shared/protocol.ts';
import type { RaceState } from '../shared/rules/race.ts';
import type { Standings } from '../shared/rules/standings.ts';
import { AccountMenu } from './account.ts';
import type { Board } from './board.ts';
import { Connection } from './connection.ts';
import { el } from './dom.ts';
import { forgetVisits, sendVisit } from './visits.ts';

/** What all pages share. */
interface State {
  tracks: readonly TrackView[];
  /** The race or tournament on the screen. */
  race: RaceView | null;
  raceState: RaceState | null;
  /** The lobby that another player has opened while the result of the race before is still on this screen. */
  nextLobby: RaceView | null;
  /** `course` stands for the race and its track. */
  board: { readonly course: string; readonly board: Board; readonly standings: Standings } | null;
  tournament: TournamentView | null;
  /** True between a click and the server's answer, so a second click does nothing. */
  waiting: boolean;
  /** True while the server wants a login first. */
  locked: boolean;
}

export const state: State = { tracks: [], race: null, raceState: null, nextLobby: null, board: null, tournament: null, waiting: false, locked: false };

export const notice = el('div', { className: 'notice', role: 'status' });
export const page = el('div', { className: 'page' });
export const account = new AccountMenu((message) => send(message));

let connection: Connection;

/** Returns false when the message could not be sent because the server is out of reach. */
export const send = (message: ClientMessage): boolean => sendVisit(message, (m) => connection.send(m));

/** Call once, when everything is ready for messages from the server. */
export function connect(receive: (message: ServerMessage) => void): void {
  connection = new Connection(receive, (online) => {
    state.waiting = false;
    forgetVisits();
    showNotice(online ? '' : 'Lost the connection to the server. Trying again…', true);
  });
}

let noticeTimer = 0;

export function showNotice(text: string, stay = false): void {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  notice.classList.toggle('visible', text !== '');
  if (text && !stay) noticeTimer = window.setTimeout(() => showNotice(''), 4000);
}

/** Forgets what was on the screen before. */
export function leavePage(): void {
  state.tournament = null;
  state.race = null;
  state.raceState = null;
  state.nextLobby = null;
  state.board = null;
}
