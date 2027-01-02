import type { RaceSetup, RaceView } from '../../shared/protocol.ts';
import { TIME_MODES } from '../../shared/rules/time.ts';
import { withZones } from '../../shared/rules/track.ts';
import { account, send, state } from '../app.ts';
import { drawTrack } from '../board.ts';
import { timeChoices } from '../clock.ts';
import { el } from '../dom.ts';
import { canBeRated, carChoices, lapsChoice, ratedText } from '../race-choices.ts';
import { zoneChoices } from '../zones.ts';

// The window in which the host changes the settings of a race before it starts. Every change counts right away.

let shown: { readonly dialog: HTMLDialogElement; readonly body: HTMLElement; readonly code: string; drawn: string } | null = null;

/** Whether the host wants a rated race, even if somebody in it stands in the way. */
const isMeantRated = (view: RaceView): boolean => view.rated || view.unratedReason !== null;

const change = (view: RaceView, setup: RaceSetup): void => {
  if (!send({ type: 'setUpRace', setup })) fill(view);
};

function trackSection(view: RaceView): HTMLElement {
  return el('fieldset', {}, el('legend', { textContent: 'Track' }), el('div', { className: 'track-choices' }, ...state.tracks.map(({ track }) => {
    const isTooSmall = track.starts.length < view.seats.length;
    const input = el('input', { type: 'radio', name: 'track', value: track.id, checked: track.id === view.track.id, disabled: isTooSmall });
    input.onchange = () => change(view, { trackId: track.id });
    const thumb = drawTrack(withZones(track, view.zones));
    thumb.classList.add('thumb');
    thumb.ariaHidden = 'true';
    return el('label', { className: 'track-choice' }, input, thumb, el('span', { textContent: track.name }), isTooSmall && el('small', { className: 'hint', textContent: `Only room for ${track.starts.length} cars` }));
  })));
}

function timeSection(view: RaceView): HTMLElement {
  const rated = el('input', { type: 'checkbox', name: 'rated', value: 'rated', checked: isMeantRated(view), disabled: !canBeRated(view.time, view.cars) });
  rated.onchange = () => change(view, { rated: rated.checked });
  return el('fieldset', {},
    el('legend', { textContent: 'Time' }),
    timeChoices(TIME_MODES, view.time, (time) => change(view, { time })),
    account.me && el('label', { className: 'check' }, rated, 'Rated'),
    el('p', { className: 'hint', textContent: ratedText(view.time, view.cars) }));
}

function fill(view: RaceView): void {
  const { body } = shown!;
  const { activeElement } = document;
  const focused = activeElement instanceof HTMLInputElement && body.contains(activeElement) ? `input[name="${activeElement.name}"][value="${CSS.escape(activeElement.value)}"]`
    : activeElement instanceof HTMLSelectElement && body.contains(activeElement) ? 'select' : null;
  const { scrollTop } = body;
  body.replaceChildren(
    lapsChoice(view.laps, (laps) => change(view, { laps })),
    el('fieldset', {}, el('legend', { textContent: 'Zones on the track' }), zoneChoices(view.zones, (zones) => change(view, { zones }))),
    timeSection(view),
    carChoices(view.cars, (cars) => change(view, { cars })),
    // By far the longest part, so nobody has to scroll past it to find the others.
    trackSection(view));
  if (focused) body.querySelector<HTMLElement>(focused)?.focus({ preventScroll: true });
  body.scrollTop = scrollTop;
}

/** Everything that the window shows. Other news from the lobby must not draw it again under somebody's hands. */
const contentOf = (view: RaceView): string =>
  JSON.stringify([view.track.id, view.laps, view.zones, view.time, isMeantRated(view), view.cars, view.seats.length, account.me?.name, state.tracks]);

/** Opens the window with the settings. */
export function setupButton(view: RaceView): HTMLButtonElement {
  const button = el('button', { type: 'button', textContent: 'Change settings' });
  button.onclick = () => {
    const close = el('button', { type: 'button', textContent: 'Done' });
    const title = el('h1', { id: 'setup-title', textContent: 'Race settings' });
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
    shown = { dialog, body, code: view.code, drawn: contentOf(view) };
    document.body.append(dialog);
    fill(view);
    dialog.showModal();
  };
  return button;
}

/**
 * Call with every race that arrives. Brings the window up to date, and closes it when this device can no longer
 * change that race. With `isRefused` it also takes back a choice that the server did not accept.
 */
export function updateSetup(view: RaceView | null, isRefused = false): void {
  if (!shown) return;
  if (view?.status !== 'lobby' || !view.youHost || view.code !== shown.code) return shown.dialog.close();
  const content = contentOf(view);
  if (content === shown.drawn && !isRefused) return;
  shown.drawn = content;
  fill(view);
}
