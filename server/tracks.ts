import { randomUUID } from 'node:crypto';
import type { TrackView } from '../shared/protocol.ts';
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

  private constructor(store: Store) {
    this.#store = store;
  }

  /** Also brings the built-in tracks up to date. */
  static async open(store: Store): Promise<Tracks> {
    for (const [i, track] of builtInTracks.entries()) await store.tracks.save({ track, owner: null }, i);
    return new Tracks(store);
  }

  async get(id: string): Promise<Track> {
    return (await this.#find(id)).track;
  }

  async list(token: string): Promise<TrackView[]> {
    return (await this.#store.tracks.all()).map(({ track, owner }) => ({ track, yours: owner === token }));
  }

  /** The id that a drawing gets when this visitor may save it: that of the track it changes, or a new one. */
  async idFor(token: string, id: string | null): Promise<string> {
    if (id !== null) await this.#requireOwner(id, token);
    else await this.#requireRoom();
    return id ?? randomUUID();
  }

  /** Saves a drawing that has passed its check. Races keep the track they started with. */
  async save(token: string, track: Track, isNew: boolean): Promise<void> {
    // Checking takes a while, so the track may be gone or the server full by now.
    if (isNew) await this.#requireRoom();
    else await this.#requireOwner(track.id, token);
    await this.#store.tracks.save({ track, owner: token }, DRAWN_POSITION);
  }

  async delete(token: string, id: string): Promise<void> {
    await this.#requireOwner(id, token);
    await this.#store.tracks.delete(id);
  }

  async #requireRoom(): Promise<void> {
    if ((await this.#store.tracks.all()).filter((t) => t.owner !== null).length >= MAX_DRAWN_TRACKS) {
      throw new UserError('The server is full of tracks. Delete one of yours first.');
    }
  }

  async #find(id: string): Promise<TrackRecord> {
    const found = await this.#store.tracks.find(id);
    if (!found) throw new UserError('That track does not exist.');
    return found;
  }

  async #requireOwner(id: string, token: string): Promise<void> {
    if ((await this.#find(id)).owner !== token) throw new UserError('Only the device or account that drew a track can change it.');
  }
}
