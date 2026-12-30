import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';

// Going to another page is answered with the number of that visit. What the server sent before the answer was meant
// for the page before, and would bring that one back.

let last = 0;
/** The visit that the server has not answered yet, if any. */
let awaited: number | null = null;

/** Sends a message, and from then on waits for the answer if it leads to another page. */
export function sendVisit(message: ClientMessage, send: (message: ClientMessage) => boolean): boolean {
  if (message.type !== 'open' && message.type !== 'close') return send(message);
  if (!send({ ...message, visit: last + 1 })) return false;
  awaited = ++last;
  return true;
}

/** Whether a message is about the page before, or only the answer to a visit itself. */
export function isPast(message: ServerMessage): boolean {
  if (message.type === 'visit') {
    if (message.visit === awaited) awaited = null;
    return true;
  }
  return awaited !== null && (message.type === 'race' || message.type === 'tournament' || message.type === 'closed');
}

/** Call when the connection is back: whatever was asked before gets no answer any more. */
export const forgetVisits = (): void => void (awaited = null);
