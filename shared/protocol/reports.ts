/** What a player has told the admins about: a line in a chat, or the names at a race or tournament. */
export interface ReportView {
  readonly id: number;
  /** The race or tournament. */
  readonly code: string;
  /** The line as it was when it was reported, or the names that everyone sees there. */
  readonly text: string;
  /** Whether it is a line in the chat. */
  readonly isLine: boolean;
  /** The account that wrote the line, by its name of today. */
  readonly writer: string | null;
  readonly reporter: string;
  /** In milliseconds since 1970. */
  readonly at: number;
}

/** Messages from the browser. */
export type ReportRequest =
  /** Reports a line in the chat of the race on the screen. */
  | { readonly type: 'reportLine'; readonly line: number }
  /** Reports the names at the race or tournament with this code. */
  | { readonly type: 'reportNames'; readonly code: string }
  /** Only for admins: takes a report off the list and leaves everything as it is. */
  | { readonly type: 'dismissReport'; readonly id: number }
  /** Only for admins: deletes the line, race or tournament that a report is about. */
  | { readonly type: 'deleteReported'; readonly id: number };

/** Messages from the server. */
export type ReportNews =
  | { readonly type: 'reported' }
  /** An admin has deleted a line. */
  | { readonly type: 'unsaid'; readonly code: string; readonly line: number };
