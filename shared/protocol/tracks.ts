import type { TrackDraft } from '../rules/draft.ts';
import type { Track } from '../rules/track.ts';

export interface TrackView {
  readonly track: Track;
  /** Whether this device drew the track and may change or delete it. */
  readonly yours: boolean;
}

/** Messages from the browser. */
export type TrackRequest =
  /** Saves a drawn track. With an id it replaces that track, without one it adds a new track. The answer has the same `save`. */
  | { readonly type: 'saveTrack'; readonly id: string | null; readonly draft: TrackDraft; readonly save?: number }
  | { readonly type: 'deleteTrack'; readonly id: string };

/** Messages from the server. */
export type TrackNews =
  | { readonly type: 'tracks'; readonly tracks: readonly TrackView[] }
  | { readonly type: 'trackSaved'; readonly id: string; readonly save?: number };
