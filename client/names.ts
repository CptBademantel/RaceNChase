import { MAX_NAME_LENGTH } from '../shared/protocol.ts';
import { MAX_PLAYERS } from '../shared/rules/race.ts';
import { account } from './app.ts';
import { el } from './dom.ts';

export const NAMES_KEY = 'race-n-chase-names';
/** Who else plays at this screen while somebody is logged in. */
const GUESTS_KEY = 'race-n-chase-guests';

/** The names to start with. Somebody who is logged in always comes first, under the name of the account. */
export function savedNames(): string[] {
  const { me } = account;
  try {
    const names: unknown = JSON.parse(localStorage.getItem(me ? GUESTS_KEY : NAMES_KEY) ?? '');
    if (me && Array.isArray(names) && names.every((n) => typeof n === 'string')) return [me.name, ...names].slice(0, MAX_PLAYERS);
    if (Array.isArray(names) && names.length > 0 && names.every((n) => typeof n === 'string')) return names.slice(0, MAX_PLAYERS);
  } catch {
    // Nothing usable saved yet.
  }
  return me ? [me.name] : ['Player 1', 'Player 2'];
}

/** The list of people playing on this device, used for both creating and joining a race. */
export function nameFields(names: string[], limit: number): { element: HTMLElement; read: () => string[] } {
  const { me } = account;
  const list = el('div', { className: 'names' });
  const add = el('button', { type: 'button', className: 'quiet', textContent: 'Add player at this screen' });
  const inputs = (): HTMLInputElement[] => [...list.querySelectorAll('input')];
  const refresh = (): void => {
    const count = inputs().length;
    add.hidden = count >= limit;
    list.querySelectorAll('button').forEach((b) => (b.hidden = count === 1));
    inputs().forEach((input, i) => (input.ariaLabel = `Name ${i + 1}`));
  };
  const addRow = (name: string): HTMLInputElement => {
    const input = el('input', { value: name, maxLength: MAX_NAME_LENGTH, required: true, autocomplete: 'off' });
    const remove = el('button', { type: 'button', className: 'quiet', textContent: 'Remove' });
    const isMe = me !== null && inputs().length === 0;
    input.readOnly = isMe;
    const row = el('div', { className: 'name-row' }, input, !isMe && remove);
    remove.onclick = () => {
      row.remove();
      refresh();
    };
    list.append(row);
    refresh();
    return input;
  };
  names.slice(0, limit).forEach(addRow);
  add.onclick = () => addRow(`Player ${inputs().length + 1}`).select();
  return {
    element: el('div', {}, list, add),
    read: () => {
      const result = inputs().map((i) => i.value.trim());
      localStorage.setItem(me ? GUESTS_KEY : NAMES_KEY, JSON.stringify(me ? result.slice(1) : result));
      return result;
    },
  };
}
