import { randomUUID } from 'node:crypto';
import type { TrackView } from '../shared/protocol.ts';
import type { Track } from '../shared/rules/track.ts';
import { builtInTracks } from '../shared/tracks/index.ts';
import { UserError } from './errors.ts';
import type { Store, TrackRecord } from './store.ts';

const MAX_DRAWN_TRACKS = 10_000;
const MAX_TRACKS_EACH = 20;
/** Drawn tracks are listed after the ones that come with the game. */
const DRAWN_POSITION = 1000;

/** The tracks to choose from: the built-in ones and those people have drawn. */
export class Tracks {
  readonly #store: Store;

  /** Whether drawn tracks are only for those who drew them and their friends, since anybody can come to this server. */
  readonly areForFriends: boolean;

  private constructor(store: Store, areForFriends: boolean) {
    this.#store = store;
    this.areForFriends = areForFriends;
  }

  /** Also brings the built-in tracks up to date. */
  static async open(store: Store, areForFriends = false): Promise<Tracks> {
    for (const [i, track] of builtInTracks.entries()) await store.tracks.save({ track, owner: null }, i);
    return new Tracks(store, areForFriends);
  }

  async get(id: string): Promise<Track> {
    return (await this.#find(id)).track;
  }

  /** What this visitor can choose from. `friends` are the owners they are friends with. */
  async list(token: string, friends: ReadonlySet<string>): Promise<TrackView[]> {
    const found = this.areForFriends ? await this.#store.tracks.of([token, ...friends]) : await this.#store.tracks.all();
    return found.map(({ track, owner }) => ({ track, yours: owner === token }));
  }

  /** The id that a drawing gets when this visitor may save it: that of the track it changes, or a new one. */
  async idFor(token: string, id: string | null): Promise<string> {
    if (id !== null) await this.#requireOwner(id, token);
    else await this.#requireRoom(token);
    return id ?? randomUUID();
  }

  /** Saves a drawing that has passed its check. Races keep the track they started with. */
  async save(token: string, track: Track, isNew: boolean): Promise<void> {
    // Checking takes a while, so the track may be gone or the server full by now.
    if (isNew) await this.#requireRoom(token);
    else await this.#requireOwner(track.id, token);
    await this.#store.tracks.save({ track, owner: token }, DRAWN_POSITION);
  }

  async delete(token: string, id: string): Promise<void> {
    await this.#requireOwner(id, token);
    await this.#store.tracks.delete(id);
  }

  async #requireRoom(token: string): Promise<void> {
    if (await this.#store.tracks.countDrawn(token) >= MAX_TRACKS_EACH) throw new UserError(`You can keep ${MAX_TRACKS_EACH} drawn tracks. Delete one of yours first.`);
    if (await this.#store.tracks.countDrawn() >= MAX_DRAWN_TRACKS) throw new UserError('The server is full of tracks. Save yours as a file for now.');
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
