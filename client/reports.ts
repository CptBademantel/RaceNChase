import type { ClientMessage, ReportView } from '../shared/protocol.ts';
import { el, sureButton } from './dom.ts';

const dayAndTime = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

type Send = (message: ClientMessage) => unknown;

/** Tells the admins about the names at a race or tournament. */
export const reportNames = (code: string, send: Send): HTMLButtonElement =>
  sureButton('Report names', 'Really report?', () => send({ type: 'reportNames', code }));

/** What players have reported, for admins. */
export const reportRows = (reports: readonly ReportView[], me: string, send: Send, open: (code: string) => void): HTMLElement[] =>
  reports.map((r) => {
    const look = el('button', { type: 'button', className: 'quiet', textContent: 'Look' });
    look.onclick = () => open(r.code);
    const ok = el('button', { type: 'button', className: 'quiet', textContent: 'It is fine' });
    ok.onclick = () => send({ type: 'dismissReport', id: r.id });
    const { writer } = r;
    return el('div', { className: 'person' },
      el('div', {}, r.text, el('div', { className: 'hint', textContent: `${r.isLine ? 'message in' : 'names at'} ${r.code}, reported by ${r.reporter}, ${dayAndTime.format(r.at)}` })),
      look, ok,
      sureButton(r.isLine ? 'Delete message' : 'Delete all of it', 'Really delete?', () => send({ type: 'deleteReported', id: r.id })),
      writer !== null && writer !== me && sureButton(`Block ${writer}`, 'Really block?', () => send({ type: 'block', name: writer, blocked: true })));
  });
