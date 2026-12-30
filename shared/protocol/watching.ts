/** Who may watch a race once it runs. The players always can. With 'friends' a friend of any player may. */
export const WATCH_MODES = ['everyone', 'friends', 'nobody'] as const;
export type WatchMode = (typeof WATCH_MODES)[number];

/** Messages from the browser. */
export type WatchRequest =
  /** Decides who may watch, before the start. */
  | { readonly type: 'setWatch'; readonly watch: WatchMode };

/** Messages from the server. */
export type WatchNews =
  /** Somebody started or stopped watching. Nothing else about the race changed. */
  | { readonly type: 'watchers'; readonly code: string; readonly watchers: number };
