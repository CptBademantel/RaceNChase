import { randomUUID } from 'node:crypto';
import type { TrackView } from '../shared/protocol.ts';
import { finishDraft, type TrackDraft } from '../shared/rules/draft.ts';
import type { Track } from '../shared/rules/track.ts';
import { builtInTracks } from '../shared/tracks/index.ts';
import { UserError } from './errors.ts';
import type { Store, TrackRecord } from './store.ts';

const MAX_DRAWN_TRACKS = 200;
/** Drawn tracks are listed after the ones that come with the game. */
const DRAWN_POSITION = 1000;

/** The tracks to choose from: the built-in ones and those people have drawn. */
export class Tracks {
  readonly #store: Store;

  constructor(store: Store) {
    this.#store = store;
    builtInTracks.forEach((track, i) => store.saveTrack({ track, owner: null }, i));
  }

  get(id: string): Track {
    return this.#find(id).track;
  }

  list(token: string): TrackView[] {
    return this.#store.tracks().map(({ track, owner }) => ({ track, yours: owner === token }));
  }

  /** Saves a drawing, after the same checks that the editor runs. Races keep the track they started with. */
  save(token: string, id: string | null, draft: TrackDraft): Track {
    if (id !== null) this.#requireOwner(id, token);
    else if (this.#store.tracks().filter((t) => t.owner !== null).length >= MAX_DRAWN_TRACKS) {
      throw new UserError('The server is full of tracks. Delete one of yours first.');
    }
    const result = finishDraft(draft, id ?? randomUUID());
    if ('problem' in result) throw new UserError(result.problem);
    this.#store.saveTrack({ track: result.track, owner: token }, DRAWN_POSITION);
    return result.track;
  }

  delete(token: string, id: string): void {
    this.#requireOwner(id, token);
    this.#store.deleteTrack(id);
  }

  #find(id: string): TrackRecord {
    const found = this.#store.tracks().find((t) => t.track.id === id);
    if (!found) throw new UserError('That track does not exist.');
    return found;
  }

  #requireOwner(id: string, token: string): void {
    if (this.#find(id).owner !== token) throw new UserError('Only the device that drew a track can change it.');
  }
}
