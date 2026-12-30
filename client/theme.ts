import { el } from './dom.ts';

/** Every theme needs a block with the same id in themes.css. The first one is the default. */
const THEMES = [
  { id: 'neon', label: 'Neon' },
  { id: 'paper', label: 'Paper' },
] as const;

/** index.html reads the same key before the first paint. */
const THEME_KEY = 'race-n-chase-theme';

function currentTheme(): string {
  const id = document.documentElement.dataset.theme;
  return THEMES.find((t) => t.id === id)?.id ?? THEMES[0].id;
}

/** A menu that changes the look of the page right away and remembers it on this device. */
export function themeSwitch(): HTMLElement {
  const menu = el('select', {}, ...THEMES.map((t) => el('option', { value: t.id, textContent: t.label, selected: t.id === currentTheme() })));
  menu.onchange = () => {
    document.documentElement.dataset.theme = menu.value;
    localStorage.setItem(THEME_KEY, menu.value);
  };
  return el('label', { className: 'theme' }, 'Theme', menu);
}
