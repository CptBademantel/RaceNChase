import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';

const TOKEN_KEY = 'race-n-chase-device';

/** A secret that tells the server which seats belong to this browser. */
function deviceToken(): string {
  const saved = localStorage.getItem(TOKEN_KEY);
  if (saved && /^[0-9a-f]{32}$/.test(saved)) return saved;
  // crypto.randomUUID is missing on plain http network addresses; this works there too.
  const token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(TOKEN_KEY, token);
  return token;
}

/** A connection to the server that comes back by itself when it drops. */
export class Connection {
  #socket: WebSocket | null = null;
  #retry = 0;
  readonly #onMessage: (message: ServerMessage) => void;
  readonly #onStatus: (online: boolean) => void;

  constructor(onMessage: (message: ServerMessage) => void, onStatus: (online: boolean) => void) {
    this.#onMessage = onMessage;
    this.#onStatus = onStatus;
    this.#connect();
  }

  /** Returns false when the message could not be sent because the server is out of reach. */
  send(message: ClientMessage): boolean {
    if (this.#socket?.readyState !== WebSocket.OPEN) return false;
    this.#socket.send(JSON.stringify(message));
    return true;
  }

  #connect(): void {
    const url = new URL('ws', document.baseURI);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.hash = '';
    const socket = new WebSocket(url);
    this.#socket = socket;
    socket.onopen = () => {
      this.#retry = 0;
      this.send({ type: 'hello', token: deviceToken() });
      this.#onStatus(true);
    };
    socket.onmessage = (event) => this.#onMessage(JSON.parse(event.data));
    socket.onclose = () => {
      this.#onStatus(false);
      setTimeout(() => this.#connect(), Math.min(500 * 2 ** this.#retry++, 5000));
    };
  }
}
