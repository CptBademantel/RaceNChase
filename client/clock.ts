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

  /** Forgets the old faces. Call when an update arrives, before making new ones. */
  reset(): void {
    this.#faces = [];
    this.#since = performance.now();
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
