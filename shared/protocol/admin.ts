export interface AdminView {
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
  readonly players: readonly { readonly name: string; readonly online: boolean; readonly admin: boolean; readonly blocked: boolean }[];
}

export type LinkKind = 'account' | 'pin';

/** What only an admin can ask for. */
export type AdminRequest =
  | { readonly type: 'makeLink'; readonly note: string }
  | { readonly type: 'makePinLink'; readonly name: string }
  | { readonly type: 'cancelLink'; readonly id: number }
  | { readonly type: 'block'; readonly name: string; readonly blocked: boolean }
  | { readonly type: 'setAdmin'; readonly name: string; readonly admin: boolean };

/** Messages from the server. */
export type AdminNews =
  /** The answer to `makeLink` and `makePinLink`. */
  | { readonly type: 'link'; readonly kind: LinkKind; readonly link: string; readonly note: string; readonly expiresAt: number };
