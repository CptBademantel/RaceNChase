import { linkInAddress } from './account.ts';
import { account, leavePage, page } from './app.ts';
import { el } from './dom.ts';

/** The page to log in on, or to use a link for an account. Everything else waits behind it. */
export function showGate(): void {
  // Coming back online must not throw away what is in the form.
  if (page.classList.contains('gate') && page.dataset.gate === location.hash) return;
  leavePage();
  document.title = 'Race n Chase';
  page.dataset.gate = location.hash;
  page.className = 'page gate';
  page.replaceChildren(el('section', { className: 'panel account-form' }, ...account.gate(linkInAddress())));
}
