import type { ReportView } from './reports.ts';

export interface AdminView {
  /** The ones that have waited longest, up to 50. */
  readonly reports: readonly ReportView[];
  readonly playerCount: number;
  /** Links that still work. The links themselves are shown only once, when they are made. */
  readonly links: readonly {
    readonly id: number;
    /** `account` makes a new account, `pin` sets a new PIN for one. */
    readonly kind: LinkKind;
    /** Who it is for. */
    readonly note: string;
    /** In milliseconds since 1970. */
    readonly expiresAt: number;
  }[];
  /** Up to 50 whose names fit the search. */
  readonly players: readonly { readonly name: string; readonly online: boolean; readonly admin: boolean; readonly blocked: boolean }[];
}

export type LinkKind = 'account' | 'pin';

/** What only an admin can ask for. */
export type AdminRequest =
  | { readonly type: 'makeLink'; readonly note: string }
  | { readonly type: 'makePinLink'; readonly name: string }
  | { readonly type: 'cancelLink'; readonly id: number }
  | { readonly type: 'block'; readonly name: string; readonly blocked: boolean }
  /** Shows only players with this in their name. Nothing shows them all again. */
  | { readonly type: 'findPlayers'; readonly text: string }
  | { readonly type: 'setAdmin'; readonly name: string; readonly admin: boolean };

/** Messages from the server. */
export type AdminNews =
  /** The answer to `makeLink` and `makePinLink`. */
  | { readonly type: 'link'; readonly kind: LinkKind; readonly link: string; readonly note: string; readonly expiresAt: number };
