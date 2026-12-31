import { GARMIN_CODE_LENGTH, type ClientMessage } from '../shared/protocol.ts';
import { el } from './dom.ts';

/** The form that logs a Garmin watch in, with the code that the watch shows. */
export function garminForm(send: (message: ClientMessage) => boolean): HTMLElement {
  const code = el('input', {
    required: true, inputMode: 'numeric', autocomplete: 'off', minLength: GARMIN_CODE_LENGTH, maxLength: GARMIN_CODE_LENGTH,
    pattern: `[0-9]{${GARMIN_CODE_LENGTH}}`, title: `${GARMIN_CODE_LENGTH} digits`,
  });
  const form = el('form', {},
    el('label', { className: 'stacked' }, 'Code on the watch', code),
    el('button', { type: 'submit', textContent: 'Connect watch' }),
    el('p', { className: 'hint', textContent: 'Only type a code from your own watch, since it can then race as you. Changing your PIN disconnects it again.' }));
  form.onsubmit = (event) => {
    event.preventDefault();
    if (send({ type: 'linkGarmin', code: code.value })) form.reset();
  };
  return el('details', {}, el('summary', { textContent: 'Connect a Garmin watch' }), form);
}
