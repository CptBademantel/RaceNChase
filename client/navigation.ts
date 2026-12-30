import { linkInAddress } from './account.ts';
import { codeInAddress, editorInAddress, NEW_TOURNAMENT } from './address.ts';
import { account, page, send, showNotice, state } from './app.ts';
import { showEditor } from './editor-page.ts';
import { showGate } from './gate.ts';
import { showHome } from './home/home.ts';
import { leavingNotice } from './race/leaving.ts';
import { showNewTournament } from './tournament-page.ts';

export function goHome(): void {
  if (state.locked) return;
  const warning = leavingNotice(state.race, state.raceState);
  if (warning) showNotice(warning);
  history.pushState(null, '', location.pathname + location.search);
  send({ type: 'close' });
  showHome();
}

/** Shows the page that the address asks for: a race, the editor or home. */
export function followAddress(): void {
  if (linkInAddress() && account.me) {
    // The page that the link opens is still there when it was just used.
    if (!page.classList.contains('gate')) showNotice('You are already logged in, so the link was not used.');
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (state.locked || linkInAddress()) return showGate();
  if (codeInAddress()) return void send({ type: 'open', code: codeInAddress() });
  send({ type: 'close' });
  if (editorInAddress()) showEditor();
  else if (location.hash === NEW_TOURNAMENT) showNewTournament();
  else showHome();
}
