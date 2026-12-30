import type { RaceView } from '../shared/protocol.ts';
import { TIME_LIMITS, type TimeMode } from '../shared/rules/time.ts';
import { el } from './dom.ts';

/** Below this many seconds a clock turns red and shows tenths. */
const LOW = 5;

const NAMES: Record<TimeMode, string> = { none: 'No limit', rapid: 'Rapid', blitz: 'Blitz', bullet: 'Bullet' };

export const timeName = (mode: TimeMode): string => NAMES[mode];

export function timeDetail(mode: TimeMode): string {
  const limit = TIME_LIMITS[mode];
  return limit ? `${limit.start} s + ${limit.perTurn} s a turn` : 'Think as long as you like';
}

/** The time modes to choose from, as a row of cards. */
export function timeChoices(modes: readonly TimeMode[], chosen: TimeMode, onChoose: (mode: TimeMode) => void): HTMLElement {
  return el('div', { className: 'choices' }, ...modes.map((mode) => {
    const input = el('input', { type: 'radio', name: 'time', value: mode, checked: mode === chosen });
    input.onchange = () => onChoose(mode);
    return el('label', { className: 'choice' }, input, el('span', {}, el('b', { textContent: timeName(mode) }), el('span', { className: 'hint', textContent: timeDetail(mode) })));
  }));
}

const seen = new WeakMap<object, number>();

/** Milliseconds since a view from the server was first shown. Its times are from then, also when it is drawn again. */
export function ageOf(view: object): number {
  const since = seen.get(view) ?? performance.now();
  seen.set(view, since);
  return performance.now() - since;
}

/** A line of text with a time in it that counts down for as long as the line is on the page. */
export function countdown(left: number, text: (time: string) => string): HTMLElement {
  const end = performance.now() + left;
  const line = el('p', { className: 'hint' });
  const show = (): void => void (line.textContent = text(clockText(Math.max(0, end - performance.now()))));
  show();
  const timer = setInterval(() => (line.isConnected ? show() : clearInterval(timer)), 500);
  return line;
}

function clockText(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds <= LOW) return (Math.floor(ms / 100) / 10).toFixed(1);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Shows the time left in a race, counting down between the updates from the server. */
export class Clocks {
  #faces: { face: HTMLElement; left: number; ticks: boolean }[] = [];
  #since = 0;

  constructor() {
    setInterval(() => this.#tick(), 100);
  }

  /** Forgets the old faces. Call before making new ones. */
  reset(view: RaceView): void {
    this.#faces = [];
    this.#since = performance.now() - ageOf(view);
  }

  /** A clock for one car, or false when it has none. */
  face(view: RaceView, seat: number, current: number): HTMLElement | false {
    if (!view.clock || view.seats[seat]!.ai) return false;
    const ticks = view.clock.running && seat === current;
    const face = el('span', { className: ticks ? 'clock ticking' : 'clock', role: 'timer', ariaLabel: `Time left for ${view.seats[seat]!.name}` });
    this.#faces.push({ face, left: view.clock.left[seat]!, ticks });
    this.#tick();
    return face;
  }

  #tick(): void {
    const passed = performance.now() - this.#since;
    for (const { face, left, ticks } of this.#faces) {
      const now = Math.max(0, ticks ? left - passed : left);
      const text = clockText(now);
      if (face.textContent !== text) face.textContent = text;
      face.classList.toggle('low', now <= LOW * 1000);
    }
  }
}
