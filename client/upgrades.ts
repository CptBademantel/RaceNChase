import type { CarColor, RaceView } from '../shared/protocol.ts';
import { CARS, PARTS, PLAIN, SLOTS, type Build, type CarId, type PartId } from '../shared/garage.ts';
import { characterOf, DIFFERENT_CARS, isUseful, PART_CHARACTERS, withCar, type CarRules } from '../shared/upgrades.ts';
import { send } from './app.ts';
import { drawCarAlone } from './cars.ts';
import { el, svg } from './dom.ts';
import { garageCard } from './garage-card.ts';

// How cars and upgrades drive, in words and pictures, and the window that puts a car together for one race.

export const CAR_RULE_NAMES: Record<CarRules, string> = { same: 'All the same', own: 'Own cars', all: 'All cars' };

/** For the facts about a race. */
export const CAR_RULE_TEXTS: Record<CarRules, string> = {
  same: 'All cars drive the same',
  own: 'Cars drive differently: everyone uses their own car and upgrades',
  all: 'Cars drive differently: everyone can take any car and upgrades',
};

const nameOf = (items: readonly { readonly id: string; readonly name: string }[], id: string): string => items.find((i) => i.id === id)!.name;

/** "Rally car with Big engine and Roll cage". */
export function buildText({ car, parts }: Build): string {
  const names = parts.map((id) => nameOf(PARTS, id));
  return nameOf(CARS, car) + (names.length > 0 ? ` with ${names.join(' and ')}` : '');
}

/** What is good and bad about a car or an upgrade. */
export function characterLines(character: { readonly strength: string; readonly weakness: string } | null): HTMLElement[] {
  if (!character) return [el('span', { className: 'hint', textContent: 'Drives by the plain rules' })];
  const line = (sign: string, says: string, text: string): HTMLElement =>
    el('span', { className: `trait ${says.toLowerCase()}` }, el('b', { textContent: sign, ariaHidden: 'true' }), el('span', { className: 'unseen', textContent: `${says}: ` }), el('span', { textContent: text }));
  return [line('+', 'Strength', character.strength), line('\u2212', 'Weakness', character.weakness)];
}

const DRAWINGS: Record<PartId, string> = {
  engine: 'M-.8 -.2H-.55V-.45H.35L.55 -.2H.8V.35H.55L.35 .55H-.45L-.55 .35H-.8zM-.35 -.68H.15M-.1 -.68V-.45',
  brakes: 'M.62 0A.62 .62 0 1 1 -.62 0A.62 .62 0 1 1 .62 0zM.2 0A.2 .2 0 1 1 -.2 0A.2 .2 0 1 1 .2 0zM.4 -.72Q.85 -.4 .85 0Q.85 .4 .4 .72M-.4 -.1h0M-.25 .33h0M.2 .38h0M-.2 -.38h0',
  tires: 'M.5 0A.5 .5 0 1 1 -.5 0A.5 .5 0 1 1 .5 0zM.2 0A.2 .2 0 1 1 -.2 0A.2 .2 0 1 1 .2 0zM.55 0H.78M-.55 0H-.78M0 .55V.78M0 -.55V-.78M.39 .39L.55 .55M-.39 .39L-.55 .55M.39 -.39L.55 -.55M-.39 -.39L-.55 -.55',
  cage: 'M-.9 .6V.2L-.45 -.55H.45L.9 .2V.6M-.9 .2H.9M-.45 -.55L0 .2L.45 -.55M0 .2V.6',
};

const drawPart = (id: PartId): SVGSVGElement => svg('svg', { viewBox: '-2.3 -1 4.6 2', class: 'part', 'aria-hidden': 'true' }, svg('path', { d: DRAWINGS[id] }));

/** The upgrades as cards. `lockedText` says what is still missing for one that cannot be used yet. */
export function partCards(build: Build, onPick: (parts: readonly PartId[]) => void, lockedText: (id: PartId) => readonly HTMLElement[] = () => []): HTMLElement {
  return el('fieldset', {},
    el('legend', { textContent: `Upgrades: ${build.parts.length} of ${SLOTS}` }),
    el('div', { className: 'garage-items' }, ...PARTS.map(({ id, name }) => {
      const checked = build.parts.includes(id);
      const missing = lockedText(id);
      const more = [...build.parts, id];
      const obstacle = checked || missing.length > 0 || isUseful({ car: build.car, parts: more }) ? null
        : build.parts.length === SLOTS ? 'Take another one out first' : isUseful({ car: build.car, parts: [id] }) ? 'Does not go together with the other one' : 'Does nothing for this car';
      return garageCard({
        kind: 'checkbox', group: 'part', value: id, title: name, picture: drawPart(id), checked, disabled: missing.length > 0 || obstacle !== null, locked: missing.length > 0,
        details: [...missing, ...characterLines(PART_CHARACTERS[id]), obstacle && el('span', { className: 'hint', textContent: obstacle })],
        onPick: (on) => onPick(on ? more : build.parts.filter((p) => p !== id)),
      });
    })));
}

/** The cars that drive differently, with the one that is picked. */
const carCards = (car: CarId, color: CarColor, onPick: (car: CarId) => void): HTMLElement =>
  el('fieldset', {},
    el('legend', { textContent: 'Car' }),
    el('div', { className: 'garage-items' }, ...DIFFERENT_CARS.map((id) => garageCard({
      kind: 'radio', group: 'build-car', value: id, title: nameOf(CARS, id), picture: drawCarAlone(id, color), checked: id === car, disabled: false,
      details: characterLines(characterOf(id)), onPick: () => onPick(id),
    }))));

let shown: { readonly dialog: HTMLDialogElement; readonly body: HTMLElement; readonly seat: number } | null = null;

function fill(view: RaceView, build = view.seats[shown!.seat]!.build ?? { car: PLAIN.car, parts: [] }): void {
  const { seat, body } = shown!;
  const { color } = view.seats[seat]!;
  const change = (next: Build): void => {
    // Shown right away, so that a quick second click adds to the first. The race comes back from the server with it.
    fill(view, send({ type: 'setBuild', seat, car: next.car, parts: next.parts }) ? next : build);
  };
  const focused = document.activeElement instanceof HTMLInputElement && body.contains(document.activeElement) ? document.activeElement.value : null;
  body.replaceChildren(
    carCards(build.car, color, (car) => change(withCar(build, car))),
    partCards(build, (parts) => change({ ...build, parts })),
    el('p', { className: 'hint', textContent: 'This is only for this race, and everyone can see it. Your garage stays as it is.' }));
  if (focused !== null) body.querySelector<HTMLInputElement>(`input[value=${focused}]`)?.focus();
}

/** Opens the window that puts a car together, for a race in which everyone can take any car. */
export function buildButton(view: RaceView, seat: number): HTMLButtonElement {
  const button = el('button', { type: 'button', textContent: 'Set up car' });
  button.onclick = () => {
    const close = el('button', { type: 'button', textContent: 'Close' });
    const title = el('h1', { id: 'build-title', textContent: `Car of ${view.seats[seat]!.name}` });
    const body = el('div', { className: 'garage-body' });
    const dialog = el('dialog', { className: 'garage' }, el('div', { className: 'garage-top' }, title, close), body);
    dialog.setAttribute('aria-labelledby', title.id);
    close.onclick = () => dialog.close();
    dialog.onclick = (event) => {
      // A click on the dimmed page around the window lands on the dialog itself.
      if (event.target === dialog) dialog.close();
    };
    dialog.onclose = () => {
      dialog.remove();
      shown = null;
    };
    shown = { dialog, body, seat };
    document.body.append(dialog);
    fill(view);
    dialog.showModal();
  };
  return button;
}

/** Call with every race that arrives. Brings the window up to date, and closes it when the lobby is over. */
export function updateBuild(view: RaceView | null): void {
  if (!shown) return;
  if (view?.status === 'lobby' && view.cars === 'all' && view.seats[shown.seat]?.yours) fill(view);
  else shown.dialog.close();
}
