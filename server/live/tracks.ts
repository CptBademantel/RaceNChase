import { requireAccount, type Handlers, type Live } from './live.ts';

/** Keeps the tracks to choose from up to date. */
export interface TrackScreens {
  readonly sendTracks: () => Promise<void>;
}

export function trackScreens(live: Live): TrackScreens {
  const { clients, tracks } = live;

  const sendTracks = async (): Promise<void> => {
    for (const c of clients) if (c.token) live.send(c, { type: 'tracks', tracks: await tracks.list(c.token) });
  };

  return { sendTracks };
}

export const trackMessages = (live: Live): Handlers<'saveTrack' | 'deleteTrack'> => ({
  saveTrack: async (m, by) => {
    requireAccount(by, 'Log in or create an account to save your track. Your drawing is kept on this device.');
    const { client, token } = by;
    const id = await live.tracks.idFor(token, m.id);
    // Nobody waits for the check: it happens after this turn, and saving gets a turn of its own.
    void live.drawings.check(token, id, m.draft).then((track) => live.inTurn(async () => {
      await live.tracks.save(token, track, m.id === null);
      await live.sendTracks();
      live.send(client, { type: 'trackSaved', id, ...(m.save !== undefined && { save: m.save }) });
    })).catch((error: unknown) => live.sendError(client, error));
  },
  deleteTrack: async (m, { token }) => {
    await live.tracks.delete(token, m.id);
    return live.sendTracks();
  },
});
