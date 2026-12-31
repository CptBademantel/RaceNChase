import type { CarColor, MeView } from '../shared/protocol.ts';
import { CARS, goalText, isUnlocked, ITEMS, newlyUnlocked, NO_DEEDS, PARTS, PLAIN, TRAILS, type Build, type DeedCounts, type Item, type Look, type PartId } from '../shared/garage.ts';
import { characterOf, withCar } from '../shared/upgrades.ts';
import { account, send, showNotice, state } from './app.ts';
import { penStyle } from './board.ts';
import { drawCar, drawMove } from './cars.ts';
import { el, svg } from './dom.ts';
import { garageCard } from './garage-card.ts';
import { characterLines, partCards } from './upgrades.ts';

// The window where an account picks its car, trail and upgrades, and sees what unlocks the others.

/** What was picked a moment ago, until the server answers, so that a quick second click adds to the first. */
let ahead: Build | null = null;

const buildNow = (): Build => ahead ?? { car: account.me?.garage.look.car ?? PLAIN.car, parts: account.me?.garage.parts ?? [] };
const lookNow = (): Look => ({ ...(account.me?.garage.look ?? PLAIN), car: buildNow().car });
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

/** How to unlock something, and how far that is. */
function goalLines(item: Item): HTMLElement[] {
  const deeds = deedsNow();
  const { goal } = item;
  if (!goal) return [];
  const done = Math.min(deeds[goal.deed], goal.times);
  const isOpen = isUnlocked(item, deeds);
  return [
    el('span', { className: 'hint', textContent: isOpen || goal.times === 1 ? goalText(goal) : `${goalText(goal)}: ${done} of ${goal.times}` }),
    ...(!isOpen && goal.times > 1 ? [el('span', { className: 'progress', ariaHidden: 'true' }, el('div', { style: `width:${(100 * done) / goal.times}%` }))] : []),
  ];
}

/** Asks for something else. The choice comes back from the server with everything else about the account. */
function choose(choice: Partial<Look> & { readonly parts?: readonly PartId[] }): void {
  if (send({ type: 'chooseLook', ...choice })) ahead = { ...withCar(buildNow(), choice.car ?? buildNow().car), ...(choice.parts && { parts: choice.parts }) };
  fill();
}

function itemCard(kind: 'car' | 'trail', item: Item, look: Look, details: readonly HTMLElement[] = []): HTMLElement {
  const isOpen = isUnlocked(item, deedsNow());
  return garageCard({
    kind: 'radio', group: `garage-${kind}`, value: item.id, title: item.name, picture: drawLook(look, colorNow()), checked: lookNow()[kind] === item.id, disabled: !isOpen, locked: !isOpen,
    details: [...goalLines(item), ...details], onPick: () => choose({ [kind]: item.id }),
  });
}

function partSection(): HTMLElement {
  const deeds = deedsNow();
  return partCards(buildNow(), (parts) => choose({ parts }), (id) => {
    const part = PARTS.find((p) => p.id === id)!;
    return isUnlocked(part, deeds) ? [] : goalLines(part);
  });
}

const body = el('div', { className: 'garage-body' });

function fill(): void {
  const look = lookNow();
  const focused = document.activeElement instanceof HTMLInputElement && body.contains(document.activeElement) ? document.activeElement.value : null;
  body.replaceChildren(
    el('fieldset', {}, el('legend', { textContent: 'Car' }), el('div', { className: 'garage-items' }, ...CARS.map((car) => itemCard('car', car, { ...look, car: car.id }, characterLines(characterOf(car.id)))))),
    partSection(),
    el('fieldset', {}, el('legend', { textContent: 'Trail' }), el('div', { className: 'garage-items' }, ...TRAILS.map((trail) => itemCard('trail', trail, { ...look, trail: trail.id })))),
    el('p', { className: 'hint', textContent: 'Only races that you drive to the finish count. Strengths, weaknesses and upgrades matter only in races for own cars, which the host picks for a new race. In all others every car drives the same. You pick the color in the lobby.' }));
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
    ahead = null;
    if (!dialog.isConnected) document.body.append(dialog);
    fill();
    dialog.showModal();
  };
  return button;
}

const panel = el('section', { className: 'panel garage-panel' });

/** The own car on the start page, or for guests what an account would bring. */
export function garagePanel(): HTMLElement {
  if (!account.me) {
    const create = el('button', { type: 'button', textContent: 'Create an account' });
    create.onclick = () => account.offer('Races you finish with an account unlock cars, trails and upgrades.');
    panel.replaceChildren(drawLook(PLAIN, 'blue'), el('div', {}, el('h1', { textContent: 'Garage' }), el('p', { className: 'hint', textContent: 'With an account, your races unlock other cars, trails and upgrades.' }), create));
    return panel;
  }
  const deeds = deedsNow();
  panel.replaceChildren(
    drawLook(lookNow(), 'blue'),
    el('div', {}, el('h1', { textContent: 'Garage' }), el('p', { className: 'hint', textContent: `${ITEMS.filter((item) => isUnlocked(item, deeds)).length} of ${ITEMS.length} cars, trails and upgrades unlocked` })),
    garageButton('Open'));
  return panel;
}

let known: { readonly name: string; readonly deeds: DeedCounts } | null = null;

/** Call when something about the account has changed. */
export function updateGarage(me: MeView | null): void {
  ahead = null;
  if (panel.isConnected) garagePanel();
  if (!me) dialog.close();
  if (dialog.open) fill();
  // The window at the end of a race tells what that race has unlocked. A tournament has none.
  const news = me && known?.name === me.name ? newlyUnlocked(known.deeds, me.garage.deeds) : [];
  const told = state.race?.unlocks.flatMap((u) => u.names) ?? [];
  const left = news.filter((name) => !told.includes(name));
  if (left.length > 0) showNotice(`New in your garage: ${left.join(', ')}`);
  known = me && { name: me.name, deeds: me.garage.deeds };
}
