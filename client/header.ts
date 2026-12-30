import { el } from './dom.ts';
import { rulesWindow } from './rules.ts';
import { chooseSound, chooseTheme } from './settings.ts';
import { soundSetting } from './sound/controls.ts';
import { themeSetting } from './theme.ts';

/** Filled in by Vite, see vite.config.ts. */
declare const __VERSION__: string;

/** Everything in the settings menu, from top to bottom. A wide one is a group of controls below its name. A new setting only needs a line here. */
const SETTINGS: readonly { readonly label: string; readonly control: () => HTMLElement; readonly wide?: true }[] = [
  { label: 'Sound', control: () => soundSetting(chooseSound), wide: true },
  { label: 'Theme', control: () => themeSetting(chooseTheme), wide: true },
];

/** The bar on top of every page: the way home on the left, the account, the rules and settings on the right. */
export function siteHeader(goHome: () => void, account: HTMLElement): HTMLElement {
  const brand = el('a', { className: 'brand', href: './', textContent: 'Race n Chase' });
  brand.onclick = (event) => {
    // Opening it in a new tab still works as for any other link.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    goHome();
  };
  // The browser closes a popover by itself on Escape and on a click elsewhere.
  const menu = el('div', { id: 'settings', className: 'settings', popover: 'auto', role: 'group', ariaLabel: 'Settings' },
    ...SETTINGS.map(({ label, control, wide }) => (wide
      ? el('fieldset', { className: 'setting-group' }, el('legend', { textContent: label }), control())
      : el('label', { className: 'setting' }, label, control()))),
    el('p', { className: 'hint version', textContent: `Version ${__VERSION__}` }));
  const open = el('button', { type: 'button', textContent: 'Settings', popoverTargetElement: menu });
  const rules = rulesWindow();
  const openRules = el('button', { type: 'button', textContent: 'Rules' });
  openRules.onclick = () => rules.showModal();
  return el('header', { className: 'site-header' }, brand, account, openRules, open, menu, rules);
}
