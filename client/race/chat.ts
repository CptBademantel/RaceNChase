import { MAX_CHAT_LENGTH, type ChatLine, type ChatNews, type RaceView } from '../../shared/protocol.ts';
import { account, page, send } from '../app.ts';
import { penStyle } from '../board.ts';
import { el, sureButton } from '../dom.ts';

/** The race whose chat is shown, and the newest line that was on the screen. */
let code: string | null = null;
let newest = 0;
let seen = 0;
/** What was written at other races, and not sent. */
const drafts = new Map<string, string>();
/** The message that the server gets right now. Its text stays in the box until the server has it. */
let sent: { readonly code: string; readonly text: string } | null = null;
let isLocked = false;

const list = el('ol', { className: 'chat-lines', role: 'log', ariaLabel: 'Chat', tabIndex: 0 });
const input = el('input', { type: 'text', maxLength: MAX_CHAT_LENGTH, placeholder: 'Write something', ariaLabel: 'Message', autocomplete: 'off', enterKeyHint: 'send' });
const form = el('form', {}, input, el('button', { type: 'submit', textContent: 'Send' }));
const logIn = el('button', { type: 'button', className: 'quiet', textContent: 'Log in to write' });
logIn.onclick = () => account.open();
const closed = el('p', {}, logIn);
const body = el('div', { className: 'chat-body' }, el('h2', { textContent: 'Chat' }), list, form, closed);
const badge = el('span', { className: 'badge', hidden: true });
/** Only in a race on a small screen, where the chat covers the board. */
const toggle = el('button', { type: 'button', className: 'chat-toggle' }, 'Chat', badge);
/** One element for good, so that nothing the server sends can wipe a half-written message or close the keyboard. */
const box = el('section', { className: 'chat', ariaLabel: 'Chat' }, body, toggle);

/** Remembers what was read while the tab is open, so that a reload does not bring it all back as new. */
const seenKey = (): string => `race-n-chase-chat-${code}`;
const unread = (): number => [...list.children].filter((line) => Number((line as HTMLElement).dataset.id) > seen).length;

/** Counts what came in while the chat was closed. */
function updateBadge(): void {
  if (body.checkVisibility() && newest > seen) {
    seen = newest;
    sessionStorage.setItem(seenKey(), String(seen));
  }
  const count = unread();
  badge.hidden = count === 0;
  badge.textContent = String(count);
  toggle.ariaLabel = count === 0 ? 'Chat' : `Chat, ${count} new`;
}

const toEnd = (): void => void (list.scrollTop = list.scrollHeight);

function setOpen(open: boolean): void {
  box.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
  updateBadge();
}

toggle.onclick = () => setOpen(!box.classList.contains('open'));
// It opens at the newest line, also when a new page or a resized window brings it on the screen.
new ResizeObserver(() => {
  toEnd();
  updateBadge();
}).observe(list);

form.onsubmit = (event) => {
  event.preventDefault();
  if (input.value.trim() === '') input.value = '';
  if (isLocked || code === null || input.value === '') return;
  const message = { code, text: input.value };
  // Out of reach of the server the text stays, to send it later.
  if (!send({ type: 'say', ...message })) return;
  sent = message;
  isLocked = true;
};

/** Takes the text away that has arrived. What was typed since then stays. */
export function heard(race: string): void {
  isLocked = false;
  if (sent?.code !== race) return;
  const { text } = sent;
  sent = null;
  const rest = (all: string): string => (all.startsWith(text) ? all.slice(text.length) : all);
  if (race === code) input.value = rest(input.value);
  else drafts.set(race, rest(drafts.get(race) ?? ''));
}

/** Lets a message be sent again that may not have arrived. */
export const unlockChat = (): void => void (isLocked = false);
box.onkeydown = (event) => {
  // Numbers written here must not steer the car.
  event.stopPropagation();
  if (event.key !== 'Escape' || !box.classList.contains('open')) return;
  setOpen(false);
  toggle.focus();
};

function lineOf({ id, name, color, text, at }: ChatLine): HTMLElement {
  const line = el('li', { title: new Date(at).toLocaleString() },
    el('span', { className: color ? 'chat-pen' : 'chat-pen watching', style: color ? penStyle(color) : '' }),
    el('strong', { textContent: name }),
    color === null && el('span', { className: 'hint', textContent: ' watching' }),
    ' ',
    el('span', { className: 'chat-text', textContent: text }));
  line.dataset.id = String(id);
  if (account.me && name !== account.me.name) line.append(' ', Object.assign(sureButton('Report', 'Really report?', () => send({ type: 'reportLine', line: id })), { ariaLabel: `Report this message from ${name}` }));
  return line;
}

export function receiveChat(message: Extract<ChatNews, { code: string; type: 'chat' | 'said' }>): void {
  if (message.code !== code) return;
  const lines = message.type === 'chat' ? message.lines : [message.line];
  // Whoever reads further up stays there.
  const atEnd = message.type === 'chat' || list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  if (message.type === 'chat') list.replaceChildren();
  list.append(...lines.map(lineOf));
  newest = Math.max(newest, ...lines.map((l) => l.id));
  if (atEnd) toEnd();
  updateBadge();
}

/** Takes a line away that an admin has deleted. */
export function unsay(race: string, id: number): void {
  if (race !== code) return;
  list.querySelector(`[data-id="${id}"]`)?.remove();
  updateBadge();
}

/** Lets those write who may. */
export function updateChat(): void {
  const mayWrite = account.me !== null;
  form.hidden = !mayWrite;
  closed.hidden = mayWrite;
}

/**
 * Fills the page and puts the chat behind it, except when somebody races alone. The chat is never taken off
 * the page for that, since it would lose the cursor.
 */
export function showWithChat(view: RaceView, ...parts: Node[]): void {
  if (view.solo) return page.replaceChildren(...parts);
  if (code !== view.code) {
    if (code !== null) drafts.set(code, input.value);
    code = view.code;
    newest = 0;
    seen = Number(sessionStorage.getItem(seenKey()) ?? 0);
    input.value = drafts.get(code) ?? '';
    list.replaceChildren();
    box.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  }
  updateChat();
  if (box.parentNode === page) {
    for (const part of [...page.childNodes]) if (part !== box) part.remove();
    box.before(...parts);
  } else page.replaceChildren(...parts, box);
  updateBadge();
}
