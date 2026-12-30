import { account, send } from '../app.ts';
import { el } from '../dom.ts';
import { nameFields, savedNames } from '../names.ts';

/** Kept while the lobby redraws, so an update from the server does not wipe a half-typed name. */
let joinForm: { code: string; room: number; name: string | undefined; element: HTMLElement } | null = null;

/** Makes a new form to join only when the old one no longer fits. */
export function keepJoinForm(code: string, room: number, title: string): void {
  if (joinForm?.code === code && joinForm.room === room && joinForm.name === account.me?.name) return;
  const names = nameFields(savedNames().slice(0, 1), room);
  const form = el('form', {}, el('h3', { textContent: title }), names.element, el('button', { type: 'submit', className: 'primary', textContent: 'Join' }));
  form.onsubmit = (event) => {
    event.preventDefault();
    send({ type: 'join', code, names: names.read() });
  };
  joinForm = { code, room, name: account.me?.name, element: form };
}

export const dropJoinForm = (): void => void (joinForm = null);

export const currentJoinForm = (): HTMLElement | null => joinForm?.element ?? null;
