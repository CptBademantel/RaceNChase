import { MAX_CHAT_LENGTH, type ChatLine, type ChatNews, type RaceView } from '../../shared/protocol.ts';
import { account, page, send } from '../app.ts';
import { penStyle } from '../board.ts';
import { el } from '../dom.ts';

/** The race whose chat is shown, and the newest line that was on the screen. */
let code: string | null = null;
let newest = 0;
let seen = 0;

const list = el('ol', { className: 'chat-lines', role: 'log', ariaLabel: 'Chat', tabIndex: 0 });
const input = el('input', { type: 'text', maxLength: MAX_CHAT_LENGTH, placeholder: 'Write something', ariaLabel: 'Message', autocomplete: 'off', enterKeyHint: 'send' });
const form = el('form', {}, input, el('button', { type: 'submit', textContent: 'Send' }));
const closed = el('p', { className: 'hint', textContent: 'Log in or join the race to write.' });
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
  // Out of reach of the server the text stays, to send it later.
  if (input.value.trim() === '' || send({ type: 'say', text: input.value })) input.value = '';
};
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
  return line;
}

export function receiveChat(message: ChatNews): void {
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

/** Lets those write who may. */
export function updateChat(view: RaceView): void {
  const mayWrite = account.me !== null || view.seats.some((s) => s.yours);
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
    code = view.code;
    newest = 0;
    seen = Number(sessionStorage.getItem(seenKey()) ?? 0);
    input.value = '';
    list.replaceChildren();
    box.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  }
  updateChat(view);
  if (box.parentNode === page) {
    for (const part of [...page.childNodes]) if (part !== box) part.remove();
    box.before(...parts);
  } else page.replaceChildren(...parts, box);
  updateBadge();
}
