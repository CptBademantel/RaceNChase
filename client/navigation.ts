import { linkInAddress } from './account.ts';
import { codeInAddress, EDITOR, editorInAddress, NEW_TOURNAMENT } from './address.ts';
import { account, page, send, showNotice, state } from './app.ts';
import { leavingNotice } from './race/leaving.ts';

/** The pages that an address can ask for. Those of races and tournaments come from the server. */
interface Pages {
  readonly showGate: () => void;
  readonly showHome: () => void;
  readonly showEditor: () => void;
  readonly showNewTournament: () => void;
}

let pages: Pages;

/** Call once at the start. The pages lead to each other through this file, so it must not need them itself. */
export const setPages = (all: Pages): void => void (pages = all);

export function goHome(): void {
  if (state.locked) return;
  const warning = leavingNotice(state.race, state.raceState);
  if (warning) showNotice(warning);
  history.pushState(null, '', location.pathname + location.search);
  // Somebody who goes home from the result has never seen the lobby that the others wait in.
  if (state.nextLobby?.seats.some((s) => s.yours)) send({ type: 'leave' });
  send({ type: 'close' });
  pages.showHome();
}

/** Opens the editor with one of this browser's own tracks, or with empty paper for "new". */
export function openEditor(id: string): void {
  history.pushState(null, '', EDITOR + id);
  // The answer to a click just before must not take the page away again.
  send({ type: 'close' });
  pages.showEditor();
}

export function openNewTournament(): void {
  if (!account.me) return account.offer('Players with an account can host tournaments. Everyone can join them.');
  history.pushState(null, '', NEW_TOURNAMENT);
  send({ type: 'close' });
  pages.showNewTournament();
}

/** Shows the page that the address asks for: a race, the editor or home. */
export function followAddress(): void {
  if (linkInAddress() && account.me) {
    // The page that the link opens is still there when it was just used.
    if (!page.classList.contains('gate')) showNotice('You are already logged in, so the link was not used.');
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (state.locked || linkInAddress()) return pages.showGate();
  if (codeInAddress()) return void send({ type: 'open', code: codeInAddress() });
  send({ type: 'close' });
  if (editorInAddress()) pages.showEditor();
  else if (location.hash === NEW_TOURNAMENT && account.me) pages.showNewTournament();
  else pages.showHome();
}
