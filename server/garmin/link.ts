import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { ClientMessage, InviteView, RaceSummary, RaceView, ServerMessage, TrackView } from '../../shared/protocol.ts';
import { RaceReplay } from '../../shared/rules/replay.ts';
import type { Live } from '../live/live.ts';
import { watchHome, watchRace, watchTrack, type WatchScreen } from './view.ts';

/** What a watch sends. Everything about the game is in `send`, in the words that browsers use too. */
export interface WatchRequest {
  /** The secret of the watch. */
  readonly device: string;
  readonly session: string | null;
  /** The race on the watch, to go back to after the connection was lost. */
  readonly race: string | null;
  /** The version of the screen that the watch shows. The answer waits until there is another one. */
  readonly seen: number;
  /** The track that the watch has. */
  readonly key: string | null;
  /** Something else to answer: the names of all tracks, or a code to log in with. */
  readonly want: 'tracks' | 'code' | null;
  readonly send: readonly ClientMessage[];
}

/** How long an answer waits for news, in milliseconds. Phones give up on a request after about 30 seconds. */
const PATIENCE = 8000;

/**
 * Stands in for the connection of a browser. Watches cannot open one that stays, so this one stays on the server,
 * and the watch asks what is new. To the rest of the server a watch is a browser like any other.
 */
export class WatchLink extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  readonly #live: Live;
  /** Moves on with every change. */
  #version = 1;
  #shown = '';
  #lookout: (() => void) | null = null;
  readonly #replay = new RaceReplay();
  #isLocked = false;
  #device: string | null = null;
  #session: string | null = null;
  #me: string | null = null;
  #invites: readonly InviteView[] = [];
  #tracks: readonly TrackView[] = [];
  #races: readonly RaceSummary[] = [];
  #race: { readonly view: RaceView; readonly screen: WatchScreen; readonly at: number } | null = null;
  #error: string | null = null;
  #wantsCode = false;
  /** How many requests there were. */
  #requests = 0;

  constructor(live: Live) {
    super();
    this.#live = live;
  }

  /** For the server, which takes this for a browser. */
  get asSocket(): WebSocket {
    return this as unknown as WebSocket;
  }

  send(text: string): void {
    this.#receive(JSON.parse(text) as ServerMessage);
    const now = JSON.stringify([this.#screen(), this.#error, this.#session]);
    if (now === this.#shown) return;
    this.#shown = now;
    this.#version++;
    this.#lookout?.();
  }

  ping(): void {
    this.emit('pong');
  }

  terminate(): void {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    this.#lookout?.();
    this.emit('close');
  }

  async answer(request: WatchRequest, hungUp: AbortSignal): Promise<object> {
    const number = ++this.#requests;
    // The watch has dropped the request before this one, so nobody reads its answer.
    this.#lookout?.();
    // What the watch has seen is from before the server restarted or gave it up.
    const isNew = this.#device === null;
    if (isNew) {
      this.#device = request.device;
      this.#session = request.session;
      await this.#say({ type: 'hello', token: request.device, ...(request.session !== null && { session: request.session }) });
      if (request.race !== null && !this.#isLocked) await this.#say({ type: 'open', code: request.race });
    }
    this.#wantsCode = request.want === 'code';
    for (const message of request.send) {
      this.#error = null;
      await this.#say(message);
      // What comes after it was meant for what this did not do.
      if (this.#error !== null) break;
    }
    if (request.want !== 'tracks' && request.send.length === 0 && !isNew && request.seen === this.#version) {
      await this.#news(hungUp);
      // What came is often the first of several things that belong together.
      await this.#live.inTurn(async () => {});
    }
    return number === this.#requests ? this.#answer(request) : {};
  }

  #answer(request: WatchRequest): object {
    const screen = this.#screen();
    const error = this.#error;
    this.#error = null;
    const race = this.#race;
    return {
      seen: this.#version,
      ...screen,
      ...(screen.at === 'race' && race && {
        // The clock went on since the race came.
        clock: screen.clock < 0 ? -1 : Math.max(0, screen.clock - Math.floor((Date.now() - race.at) / 1000)),
        ...(screen.key !== request.key && { track: watchTrack(race.view.track) }),
      }),
      ...(this.#session !== request.session && { session: this.#session }),
      ...(error !== null && { error }),
      ...(request.want === 'tracks' && { tracks: this.#tracks.map((t) => [t.track.id, t.track.name]) }),
    };
  }

  #screen(): WatchScreen {
    if (this.#device !== null && this.#session === null && (this.#isLocked || this.#wantsCode)) return { at: 'code', code: this.#live.garminCode(this.#device) };
    return this.#race?.screen ?? watchHome(this.#me, this.#invites, this.#races);
  }

  /** Resolves with the next change, or when it has been long enough. */
  #news(hungUp: AbortSignal): Promise<void> {
    return new Promise((done) => {
      const finish = (): void => {
        clearTimeout(timer);
        hungUp.removeEventListener('abort', finish);
        this.#lookout = null;
        done();
      };
      const timer = setTimeout(finish, PATIENCE);
      hungUp.addEventListener('abort', finish);
      this.#lookout = finish;
    });
  }

  /** Hands over a message as a browser would, and waits until the server is done with it. */
  async #say(message: ClientMessage): Promise<void> {
    this.emit('message', JSON.stringify(message));
    await this.#live.inTurn(async () => {});
  }

  #receive(message: ServerMessage): void {
    switch (message.type) {
      case 'locked':
        this.#isLocked = true;
        this.#forget();
        return;
      case 'session':
        this.#session = message.token;
        return;
      case 'welcome':
        this.#isLocked = false;
        this.#tracks = message.tracks;
        this.#know(message.me);
        return;
      case 'me':
        return this.#know(message.me);
      case 'tracks':
        this.#tracks = message.tracks;
        return;
      case 'races':
        this.#races = message.races;
        this.#race = null;
        return;
      case 'race':
        this.#race = { view: message.race, screen: watchRace(message.race, this.#replay), at: Date.now() };
        return;
      case 'closed':
        this.#race = null;
        return;
      case 'tournament':
        this.#race = null;
        this.#error = 'Tournaments are only in the browser.';
        return;
      case 'error':
        this.#error = message.message;
        return;
    }
  }

  #know(me: { readonly name: string; readonly invites: readonly InviteView[] } | null): void {
    this.#me = me?.name ?? null;
    this.#invites = me?.invites ?? [];
    if (me === null) this.#session = null;
  }

  #forget(): void {
    this.#me = null;
    this.#session = null;
    this.#race = null;
    this.#races = [];
    this.#invites = [];
  }
}
