import { drawTrack, penStyle } from './board.ts';
import { el, svg } from './dom.ts';
import { CAR_COLORS } from '../shared/protocol.ts';
import type { Track } from '../shared/rules/track.ts';

/** Every theme needs a block with the same id in themes.css and a moving background in scenes.css. The first one is the default. */
const THEMES = [
  { id: 'neon', label: 'Neon' },
  { id: 'paper', label: 'Paper' },
  { id: 'cyberpunk', label: 'Cyberpunk' },
  { id: 'steampunk', label: 'Steampunk' },
  { id: 'platformer', label: 'Jump n Run' },
  { id: 'synthwave', label: 'Synthwave' },
  { id: 'arcade', label: 'Retro arcade' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'space', label: 'Space' },
  { id: 'rally', label: 'Rally' },
  { id: 'tokyo', label: 'Tokyo night' },
  { id: 'winter', label: 'Winter' },
] as const;

/** index.html reads the same key before the first paint. */
const THEME_KEY = 'race-n-chase-theme';

/** The piece of track in every preview, with a few cars on it. */
const SAMPLE: Pick<Track, 'width' | 'height' | 'outer' | 'inner' | 'line' | 'forward'> = {
  width: 24,
  height: 15,
  outer: [{ x: 5, y: 2 }, { x: 19, y: 2 }, { x: 22, y: 5 }, { x: 22, y: 10 }, { x: 19, y: 13 }, { x: 5, y: 13 }, { x: 2, y: 10 }, { x: 2, y: 5 }],
  inner: [{ x: 8, y: 6 }, { x: 16, y: 6 }, { x: 18, y: 7.5 }, { x: 16, y: 9 }, { x: 8, y: 9 }, { x: 6, y: 7.5 }],
  line: [{ x: 9, y: 2 }, { x: 9, y: 6 }],
  forward: { x: 1, y: 0 },
};
const SAMPLE_CARS = [[17, 4], [14, 3], [4, 7], [11, 11]] as const;

function currentTheme(): string {
  const id = document.documentElement.dataset.theme;
  return THEMES.find((t) => t.id === id)?.id ?? THEMES[0].id;
}

/** The theme that was chosen in this browser, or null when nobody has chosen one. */
export const storedTheme = (): string | null => localStorage.getItem(THEME_KEY);

/** Changes the look of the page right away and remembers it in this browser. */
export function showTheme(id: string): void {
  // An account can have a theme that this version of the page does not know.
  if (!THEMES.some((t) => t.id === id)) return;
  document.documentElement.dataset.theme = id;
  document.querySelector<HTMLElement>('body > .scene')!.dataset.theme = id;
  localStorage.setItem(THEME_KEY, id);
  const card = document.querySelector<HTMLInputElement>(`input[name=theme][value=${id}]`);
  if (card) card.checked = true;
}

/** The theme in small. Its attribute gives everything inside the colors of that theme instead of the page's. */
function preview(id: string): HTMLElement {
  const scene = el('span', { className: 'scene' }, ...Array.from({ length: 6 }, () => el('i')));
  scene.dataset.theme = id;
  const track = drawTrack(SAMPLE);
  track.classList.add('thumb');
  track.append(...SAMPLE_CARS.map(([cx, cy], i) => svg('circle', { cx, cy, r: 0.9, class: 'car-body', style: penStyle(CAR_COLORS[i]!) })));
  return el('span', { className: 'theme-preview', ariaHidden: 'true' }, scene, track);
}

/** A card per theme. */
export function themeSetting(onChoose: (id: string) => void): HTMLElement {
  return el('div', { className: 'theme-choices' }, ...THEMES.map(({ id, label }) => {
    const input = el('input', { type: 'radio', name: 'theme', value: id, checked: id === currentTheme() });
    input.onchange = () => onChoose(id);
    const choice = el('label', { className: 'theme-choice' }, input, preview(id), el('span', { className: 'theme-name', textContent: label }));
    choice.dataset.theme = id;
    return choice;
  }));
}
