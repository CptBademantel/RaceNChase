import { account, leavePage, page } from '../app.ts';
import { el } from '../dom.ts';
import { garagePanel } from '../garage.ts';
import { friendsPanel } from './friends.ts';
import { newRaceForm } from './new-race.ts';
import { raceListPanel } from './race-lists.ts';

export function showHome(): void {
  account.hideInvites(() => false);
  leavePage();
  document.title = 'Race n Chase';
  page.className = 'page home';
  page.replaceChildren(
    el('p', { className: 'intro', textContent: 'Your car keeps its speed. Each turn you can only nudge it by one square, so brake before the corner.' }),
    friendsPanel(),
    newRaceForm(),
    garagePanel(),
    raceListPanel());
}
