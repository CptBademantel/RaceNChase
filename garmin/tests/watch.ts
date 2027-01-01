import { join } from 'node:path';
import { Dict, Float, fromMonkey, load, num, runtime, sym, toMonkey, type Method } from './monkey-c.ts';

// A watch that is just real enough for the app: a screen that remembers what was drawn as SVG, buttons, menus,
// and a way to the server.

type Listener = Method;

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Heights of the fonts on a screen of 260 pixels. */
const FONTS = [18, 24, 44] as const;

class Screen {
  readonly size: number;
  /** All that was drawn, as SVG. */
  shapes: string[] = [];
  words: string[] = [];
  #color = 0;
  #pen = 1;

  constructor(size: number) {
    this.size = size;
  }
  getWidth(): number {
    return this.size;
  }
  getHeight(): number {
    return this.size;
  }
  setAntiAlias(_on: boolean): void {}
  setPenWidth(width: unknown): void {
    this.#pen = num(width);
  }
  setColor(color: number, back: number): void {
    this.#color = color;
    this.#back = back;
  }
  #back = 0;
  clear(): void {
    this.shapes = [`<rect width="${this.size}" height="${this.size}" fill="${hex(this.#back)}"/>`];
    this.words = [];
  }
  fillRectangle(x: unknown, y: unknown, w: unknown, h: unknown): void {
    this.shapes.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="${hex(this.#color)}"/>`);
  }
  fillPolygon(points: unknown[][]): void {
    if (points.length < 3 || points.length > 64) throw new Error(`A watch cannot fill ${points.length} corners`);
    this.shapes.push(`<path d="M${points.map(([x, y]) => `${num(x)} ${num(y)}`).join('L')}z" fill="${hex(this.#color)}"/>`);
  }
  fillCircle(x: unknown, y: unknown, r: unknown): void {
    this.shapes.push(`<circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" fill="${hex(this.#color)}"/>`);
  }
  drawCircle(x: unknown, y: unknown, r: unknown): void {
    this.shapes.push(`<circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" fill="none" stroke="${hex(this.#color)}" stroke-width="${this.#pen}"/>`);
  }
  drawLine(a: unknown, b: unknown, c: unknown, d: unknown): void {
    this.shapes.push(`<path d="M${num(a)} ${num(b)}L${num(c)} ${num(d)}" stroke="${hex(this.#color)}" stroke-width="${this.#pen}" stroke-linecap="round"/>`);
  }
  #height(font: number): number {
    return Math.round((FONTS[font]! * this.size) / 260);
  }
  getFontHeight(font: number): number {
    return this.#height(font);
  }
  getTextWidthInPixels(words: string, font: number): number {
    return Math.ceil(words.length * this.#height(font) * 0.5);
  }
  drawText(x: unknown, y: unknown, font: number, words: string, _justify: number): void {
    if (typeof words !== 'string') throw new Error('Only text can be drawn');
    this.words.push(words);
    this.shapes.push(`<text x="${num(x)}" y="${num(y)}" font-size="${this.#height(font) * 0.86}" fill="${hex(this.#color)}" text-anchor="middle" dominant-baseline="central" font-family="Roboto, DejaVu Sans, sans-serif">${escape(words)}</text>`);
  }
}

class Base {
  initialize(): void {}
}
class AppBase extends Base {}
class View extends Base {}
/** What the app leaves out does nothing, as on a watch. */
class Delegate extends Base {
  onKey(_event: unknown): boolean { return false; }
  onTap(_event: unknown): boolean { return false; }
  onBack(): boolean { return false; }
  onMenu(): boolean { return false; }
  onNextPage(): boolean { return false; }
  onPreviousPage(): boolean { return false; }
}
class Menu2InputDelegate extends Base {}
class ConfirmationDelegate extends Base {}

class MenuItem {
  readonly label: string;
  readonly detail: string | null;
  readonly id: unknown;
  constructor(label: string, detail: string | null, id: unknown, _options: Dict) {
    if (typeof label !== 'string') throw new Error('A menu needs text');
    this.label = label;
    this.detail = detail;
    this.id = id;
  }
  getId(): unknown {
    return this.id;
  }
}
class Menu2 {
  readonly title: string;
  readonly items: MenuItem[] = [];
  constructor(options: Dict) {
    this.title = String(options.map.get(sym('title')));
  }
  addItem(item: MenuItem): void {
    this.items.push(item);
  }
}
class Confirmation {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
class VibeProfile {
  constructor(_strength: number, _time: number) {}
}

export interface WatchOptions {
  readonly server: string;
  readonly size?: number;
  /** What an earlier run has saved. */
  readonly storage?: Map<string, unknown>;
}

/** The app on a watch. */
export class Watch {
  readonly storage: Map<string, unknown>;
  readonly screen: Screen;
  readonly #views: { readonly view: any; readonly input: any }[] = [];
  readonly #timers = new Set<NodeJS.Timeout>();
  readonly #requests = new Set<AbortController>();
  readonly #app: any;
  /** Everything that the app defines. */
  readonly classes: Record<string, any>;
  /** The first thing that went wrong in the app. On a watch it would have crashed. */
  crash: unknown = null;
  buzzes = 0;
  #isStale = false;
  /** Whether the phone is out of reach. */
  isAway = false;
  /** The most that the app did in one go. */
  mostSteps = 0;
  readonly #wake: (() => void)[] = [];

  constructor({ server, size = 260, storage = new Map() }: WatchOptions) {
    this.storage = storage;
    this.screen = new Screen(size);
    const watch = this;
    const numberType = { $is: (v: unknown) => typeof v === 'number' };
    class Timer {
      #timer: NodeJS.Timeout | null = null;
      start(callback: Listener, time: number, repeat: boolean): void {
        this.stop();
        if (time < 50) throw new Error('A timer needs at least 50 ms');
        const run = (): void => void watch.run(() => callback.invoke());
        this.#timer = repeat ? setInterval(run, time) : setTimeout(run, time);
        watch.#timers.add(this.#timer);
      }
      stop(): void {
        if (this.#timer) clearTimeout(this.#timer);
      }
    }
    this.classes = load(join(import.meta.dirname, '../source'), {
      Application: {
        AppBase,
        Properties: { getValue: (_key: string) => server },
        Storage: {
          getValue: (key: string) => storage.get(key) ?? null,
          setValue: (key: string, value: unknown) => void storage.set(key, value),
          deleteValue: (key: string) => void storage.delete(key),
        },
      },
      Attention: { VibeProfile, vibrate: (_profiles: unknown[]) => void this.buzzes++ },
      Communications: {
        HTTP_REQUEST_METHOD_POST: 'POST', REQUEST_CONTENT_TYPE_JSON: 'json', HTTP_RESPONSE_CONTENT_TYPE_JSON: 'json', BLE_CONNECTION_UNAVAILABLE: -104,
        cancelAllRequests: () => this.#requests.forEach((r) => r.abort()),
        makeWebRequest: (url: string, body: Dict, _options: Dict, callback: Listener) => void this.#fetch(url, fromMonkey(body), callback),
      },
      Cryptography: { randomBytes: (n: number) => [...crypto.getRandomValues(new Uint8Array(n))] },
      Graphics: { FONT_XTINY: 0, FONT_SMALL: 1, FONT_NUMBER_MILD: 2, COLOR_WHITE: 0xffffff, COLOR_BLACK: 0, COLOR_TRANSPARENT: -1, TEXT_JUSTIFY_CENTER: 1, TEXT_JUSTIFY_VCENTER: 4 },
      Lang: { Dictionary: Dict, Number: numberType },
      Math: {
        round: (v: unknown) => new Float(Math.round(num(v))), floor: (v: unknown) => new Float(Math.floor(num(v))),
        ceil: (v: unknown) => new Float(Math.ceil(num(v))), sqrt: (v: unknown) => new Float(Math.sqrt(num(v))),
      },
      System: { getTimer: () => Math.floor(performance.now()) },
      Timer: { Timer },
      WatchUi: {
        View, BehaviorDelegate: Delegate, Menu2InputDelegate, ConfirmationDelegate, Menu2, MenuItem, Confirmation,
        KEY_ENTER: 4, CONFIRM_YES: 1, SLIDE_UP: 1, SLIDE_DOWN: 2,
        requestUpdate: () => void (this.#isStale = true),
        pushView: (view: unknown, input: unknown, _slide: number) => void this.#views.push({ view, input }),
        popView: (_slide: number) => void this.#views.pop(),
      },
    });
    this.#app = runtime.create(this.classes.RaceApp, []);
    this.run(() => {
      this.#app.onStart(null);
      const [view, input] = this.#app.getInitialView();
      this.#views.push({ view, input });
    });
  }

  /** Runs a part of the app and draws the screen, as a watch does when something has changed. */
  run(work: () => unknown): unknown {
    let result: unknown;
    try {
      runtime.steps = 0;
      result = work();
      this.mostSteps = Math.max(this.mostSteps, runtime.steps);
      this.#isStale = true;
      while (this.#isStale && this.#views.length > 0) {
        this.#isStale = false;
        runtime.steps = 0;
        this.#views[0]!.view.onUpdate(this.screen);
        this.mostSteps = Math.max(this.mostSteps, runtime.steps);
      }
    } catch (error) {
      this.crash ??= error;
    }
    this.#wake.splice(0).forEach((wake) => wake());
    return result;
  }

  async #fetch(url: string, body: object, callback: Listener): Promise<void> {
    const request = new AbortController();
    this.#requests.add(request);
    let code = -104;
    let answer: unknown = null;
    try {
      if (!this.isAway) {
        const response = await fetch(url, { method: 'POST', body: JSON.stringify(body), signal: request.signal });
        answer = toMonkey(await response.json());
        code = response.status;
      } else await new Promise((done) => setTimeout(done, 5));
    } catch {
      answer = null;
      code = -300;
    }
    this.#requests.delete(request);
    this.run(() => callback.invoke(code, answer));
  }

  /** Waits until this is true on the watch. */
  async until(when: () => boolean): Promise<void> {
    for (;;) {
      if (this.crash) throw this.crash;
      if (when()) return;
      await new Promise<void>((done) => this.#wake.push(done));
    }
  }
  sees(words: string): Promise<void> {
    return this.until(() => this.screen.words.some((w) => w.includes(words)));
  }
  get #top() {
    return this.#views.at(-1)!;
  }
  get menu(): string[] {
    const { view } = this.#top;
    return view instanceof Menu2 ? view.items.map((i) => i.label) : [];
  }
  get question(): string | null {
    const { view } = this.#top;
    return view instanceof Confirmation ? view.text : null;
  }
  choose(label: string): void {
    const { view, input } = this.#top;
    const item = view instanceof Menu2 ? view.items.find((i) => i.label === label) : undefined;
    if (!item) throw new Error(`The menu has no "${label}": ${this.menu.join(', ')}`);
    this.run(() => input.onSelect(item));
  }
  sayYes(): void {
    const { input } = this.#views.pop()!;
    this.run(() => input.onResponse(1));
  }
  /** Buttons only reach the screen when no menu is on top. */
  press(button: 'enter' | 'up' | 'down' | 'menu' | 'back'): unknown {
    const { input } = this.#top;
    return this.run(() => {
      switch (button) {
        case 'enter': return input.onKey({ getKey: () => 4 });
        case 'up': return input.onPreviousPage();
        case 'down': return input.onNextPage();
        case 'menu': return input.onMenu();
        case 'back': return input.onBack();
      }
    });
  }
  tap(x: number, y: number): void {
    this.run(() => this.#top.input.onTap({ getCoordinates: () => [x, y] }));
  }

  /** What the app knows about the race, and the place of the picked point on the screen. */
  get data(): any {
    return fromMonkey(this.#link.data);
  }
  get picked(): number {
    return this.#views[0]!.view.picked;
  }
  get #link(): any {
    return this.#views[0]!.view._link;
  }
  placeOf(option: number): [number, number] {
    const [x, y] = this.data.options[option];
    const board = this.#views[0]!.view._board;
    return [board.toX(x), board.toY(y)];
  }

  svg(): string {
    const { size, shapes } = this.screen;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><clipPath id="c"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></clipPath><g clip-path="url(#c)">${shapes.join('')}</g></svg>`;
  }

  close(): void {
    this.run(() => this.#app.onStop(null));
    for (const timer of this.#timers) clearTimeout(timer);
  }
}
