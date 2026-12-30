import type { CarColor } from './races.ts';

export const MAX_CHAT_LENGTH = 200;

export interface ChatLine {
  /** Higher than that of every line before it. */
  readonly id: number;
  /** Several names when people share a screen. */
  readonly name: string;
  /** The color of the car, or null for somebody without a seat. */
  readonly color: CarColor | null;
  readonly text: string;
  /** When it was said, in milliseconds since 1970. */
  readonly at: number;
}

/** Messages from the browser. */
export type ChatRequest =
  /** Says something to everyone who has the race on the screen. `code` is the race that the writer sees. */
  | { readonly type: 'say'; readonly code: string; readonly text: string };

/** Messages from the server. */
export type ChatNews =
  /** What was said at a race so far. Sent when it comes on the screen. */
  | { readonly type: 'chat'; readonly code: string; readonly lines: readonly ChatLine[] }
  | { readonly type: 'said'; readonly code: string; readonly line: ChatLine }
  /** Tells the writer that the server has the message, whose text can go now. */
  | { readonly type: 'heard'; readonly code: string };
