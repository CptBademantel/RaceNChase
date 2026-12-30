import type { CarColor, MeView } from '../shared/protocol.ts';
import { CARS, goalText, isUnlocked, newlyUnlocked, NO_DEEDS, PLAIN, TRAILS, type DeedCounts, type Item, type Look } from '../shared/garage.ts';
import { account, send, showNotice, state } from './app.ts';
import { penStyle } from './board.ts';
import { drawCar, drawMove } from './cars.ts';
import { el, svg } from './dom.ts';

// The window where an account picks its car and trail, and sees what unlocks the others.

const lookNow = (): Look => account.me?.garage.look ?? PLAIN;
const deedsNow = (): DeedCounts => account.me?.garage.deeds ?? NO_DEEDS;
/** The color of the own car in the race on the screen, so that the garage shows what the others see. */
const colorNow = (): CarColor => state.race?.seats.find((s) => s.yours && s.account)?.color ?? 'blue';

function numberOn(n: number): SVGElement {
  const text = svg('text', { y: 0.24 });
  text.textContent = String(n);
  return text;
}

/** A car at the end of its trail. */
export function drawLook({ car, trail }: Look, color: CarColor): SVGSVGElement {
  const at = { x: 3.4, y: 1 };
  const moves = [{ from: { x: -0.4, y: 1.6 }, to: { x: 1.2, y: 1.3 } }, { from: { x: 1.2, y: 1.3 }, to: at }];
  return svg('svg', { viewBox: '0 0 4.6 2', style: penStyle(color), 'aria-hidden': 'true' },
    svg('g', { class: 'trails' }, ...moves.flatMap((move) => drawMove(trail, move))),
    svg('g', { class: 'car', transform: `translate(${at.x} ${at.y})` }, drawCar(car, -8), numberOn(1)));
}

/** Only the car, with its number, for a list of players. */
export const carBadge = ({ car }: Look, color: CarColor, number: number): SVGSVGElement =>
  svg('svg', { viewBox: '-0.8 -0.6 1.6 1.2', class: 'car-badge', style: penStyle(color) }, svg('g', { class: 'car' }, drawCar(car, 0), numberOn(number)));

function itemCard(kind: 'car' | 'trail', item: Item, look: Look): HTMLElement {
  const deeds = deedsNow();
  const { goal } = item;
  const isOpen = isUnlocked(item, deeds);
  const input = el('input', { type: 'radio', name: `garage-${kind}`, value: item.id, checked: lookNow()[kind] === item.id, disabled: !isOpen });
  input.onchange = () => {
    // The choice comes back from the server with everything else about the account.
    if (!send({ type: 'chooseLook', [kind]: item.id })) fill();
  };
  const done = goal ? Math.min(deeds[goal.deed], goal.times) : 0;
  return el('label', { className: isOpen ? 'garage-item' : 'garage-item locked' }, input, drawLook(look, colorNow()),
    el('span', { className: 'garage-text' },
      el('strong', { textContent: item.name }),
      goal && el('span', { className: 'hint', textContent: isOpen || goal.times === 1 ? goalText(goal) : `${goalText(goal)}: ${done} of ${goal.times}` }),
      !isOpen && goal && goal.times > 1 && el('span', { className: 'progress', ariaHidden: 'true' }, el('div', { style: `width:${(100 * done) / goal.times}%` }))));
}

const body = el('div', { className: 'garage-body' });

function fill(): void {
  const look = lookNow();
  const focused = document.activeElement instanceof HTMLInputElement && body.contains(document.activeElement) ? document.activeElement.value : null;
  const logIn = el('button', { type: 'button', className: 'primary', textContent: 'Log in' });
  logIn.onclick = () => {
    dialog.close();
    account.open();
  };
  body.replaceChildren(
    ...(account.me ? [] : [el('p', { textContent: 'Unlocked cars and trails belong to an account. Log in to win them.' }), logIn]),
    el('fieldset', {}, el('legend', { textContent: 'Car' }), el('div', { className: 'garage-items' }, ...CARS.map((car) => itemCard('car', car, { ...look, car: car.id })))),
    el('fieldset', {}, el('legend', { textContent: 'Trail' }), el('div', { className: 'garage-items' }, ...TRAILS.map((trail) => itemCard('trail', trail, { ...look, trail: trail.id })))),
    el('p', { className: 'hint', textContent: 'Only races that you drive to the finish count. All cars drive the same, and you pick the color in the lobby.' }));
  if (focused !== null) body.querySelector<HTMLInputElement>(`input[value=${focused}]`)?.focus();
}

const close = el('button', { type: 'button', textContent: 'Close' });
const title = el('h1', { id: 'garage-title', textContent: 'Garage' });
const dialog = el('dialog', { className: 'garage' }, el('div', { className: 'garage-top' }, title, close), body);
dialog.setAttribute('aria-labelledby', title.id);
close.onclick = () => dialog.close();
dialog.onclick = (event) => {
  // A click on the dimmed page around the window lands on the dialog itself.
  if (event.target === dialog) dialog.close();
};

export function garageButton(text: string): HTMLButtonElement {
  const button = el('button', { type: 'button', textContent: text });
  button.onclick = () => {
    if (!dialog.isConnected) document.body.append(dialog);
    fill();
    dialog.showModal();
  };
  return button;
}

const panel = el('section', { className: 'panel garage-panel' });

/** The own car on the start page. */
export function garagePanel(): HTMLElement {
  const deeds = deedsNow();
  const items = [...CARS, ...TRAILS];
  panel.replaceChildren(
    drawLook(lookNow(), 'blue'),
    el('div', {}, el('h1', { textContent: 'Garage' }), el('p', { className: 'hint', textContent: `${items.filter((item) => isUnlocked(item, deeds)).length} of ${items.length} cars and trails unlocked` })),
    garageButton('Open'));
  return panel;
}

let known: { readonly name: string; readonly deeds: DeedCounts } | null = null;

/** Call when something about the account has changed. */
export function updateGarage(me: MeView | null): void {
  if (panel.isConnected) garagePanel();
  if (dialog.open) fill();
  // The window at the end of a race tells what that race has unlocked. A tournament has none.
  const news = me && known?.name === me.name ? newlyUnlocked(known.deeds, me.garage.deeds) : [];
  const told = state.race?.unlocks.flatMap((u) => u.names) ?? [];
  const left = news.filter((name) => !told.includes(name));
  if (left.length > 0) showNotice(`New in your garage: ${left.join(', ')}`);
  known = me && { name: me.name, deeds: me.garage.deeds };
}
