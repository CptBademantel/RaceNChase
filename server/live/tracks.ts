import type { TrackView } from '../../shared/protocol.ts';
import { requireAccount, type Handlers, type Live } from './live.ts';

/** Keeps the tracks to choose from up to date. */
export interface TrackScreens {
  /** Call after a track of `owner` changed. */
  readonly sendTracks: (owner: string) => Promise<void>;
  /** Call when these owners may have won or lost sight of each other's tracks. */
  readonly sendTracksTo: (owners: ReadonlySet<string>) => Promise<void>;
  readonly tracksOf: (token: string) => Promise<TrackView[]>;
}

export function trackScreens(live: Live): TrackScreens {
  const { clients, tracks } = live;

  const tracksOf = async (token: string): Promise<TrackView[]> => tracks.list(token, await live.friendsOf(token));

  const sendTracksTo = async (owners: ReadonlySet<string>): Promise<void> => {
    for (const c of clients) if (c.token && owners.has(c.token)) live.send(c, { type: 'tracks', tracks: await tracksOf(c.token) });
  };

  const sendTracks = async (owner: string): Promise<void> => {
    const everyone = [...clients].flatMap((c) => c.token ?? []);
    return sendTracksTo(new Set(tracks.areForFriends ? [owner, ...(await live.friendsOf(owner))] : everyone));
  };

  return { sendTracks, sendTracksTo, tracksOf };
}

export const trackMessages = (live: Live): Handlers<'saveTrack' | 'deleteTrack'> => ({
  saveTrack: async (m, by) => {
    requireAccount(by, 'Log in or create an account to save your track. Your drawing is kept on this device.');
    const { client, token } = by;
    const id = await live.tracks.idFor(token, m.id);
    // Nobody waits for the check: it happens after this turn, and saving gets a turn of its own.
    void live.drawings.check(token, id, m.draft).then((track) => live.inTurn(async () => {
      await live.tracks.save(token, track, m.id === null);
      await live.sendTracks(token);
      live.send(client, { type: 'trackSaved', id, ...(m.save !== undefined && { save: m.save }) });
    })).catch((error: unknown) => live.sendError(client, error));
  },
  deleteTrack: async (m, { token }) => {
    await live.tracks.delete(token, m.id);
    return live.sendTracks(token);
  },
});
