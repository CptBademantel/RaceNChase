import type { CarColor } from '../shared/protocol.ts';
import type { Point, Polygon } from '../shared/rules/geometry.ts';
import { isOver, moveOptions, type Accel, type MoveOption, type RaceState } from '../shared/rules/race.ts';
import type { Track } from '../shared/rules/track.ts';
import { svg } from './dom.ts';

/** The pen for each car color. All are dark enough for the white number on the car. */
export const PENS: Record<CarColor, string> = {
  blue: '#1d4fd7', red: '#d0262d', green: '#14803c', orange: '#b45309',
  purple: '#7c3aed', teal: '#0e7490', pink: '#be185d', black: '#1f2937',
};

export const path = (polygon: Polygon): string => `M${polygon.map((p) => `${p.x} ${p.y}`).join('L')}Z`;

export function gridPath(width: number, height: number): string {
  const vertical = Array.from({ length: width + 1 }, (_, x) => `M${x} 0V${height}`);
  const horizontal = Array.from({ length: height + 1 }, (_, y) => `M0 ${y}H${width}`);
  return [...vertical, ...horizontal].join('');
}

/** The arrow just past the start line that shows which way the race goes. */
export function arrowAt([s, e]: Track['line'], forward: Point): SVGElement {
  const length = Math.hypot(forward.x, forward.y);
  const x = (s.x + e.x) / 2 + (forward.x / length) * 2;
  const y = (s.y + e.y) / 2 + (forward.y / length) * 2;
  const angle = (Math.atan2(forward.y, forward.x) * 180) / Math.PI;
  return svg('path', { d: 'M-1.2 0H1.2M.4 -.8 1.2 0 .4 .8', class: 'arrow', transform: `translate(${x} ${y}) rotate(${angle})` });
}

/** The paper, track and start line, which stay the same for the whole race. */
export function drawTrack(track: Track): SVGSVGElement {
  const { width, height, outer, inner, forward } = track;
  const [s, e] = track.line;
  const surface = path(outer) + path(inner);
  const line = { x1: s.x, y1: s.y, x2: e.x, y2: e.y };
  return svg(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, class: 'board' },
    svg('path', { d: surface, class: 'surface', 'fill-rule': 'evenodd' }),
    svg('path', { d: gridPath(width, height), class: 'grid' }),
    arrowAt(track.line, forward),
    svg('line', { ...line, class: 'line-base' }),
    svg('line', { ...line, class: 'line-dash' }),
    svg('path', { d: surface, class: 'wall' }),
  );
}

export interface BoardMoves {
  /** The pen of each car, by seat. */
  readonly pens: readonly string[];
  /** Called when the player picks a destination. Null while it is not this device's turn. */
  readonly onPick: ((accel: Accel) => void) | null;
}

/** Redraws trails, cars and the nine destinations on top of the track. */
export class Board {
  readonly element: SVGSVGElement;
  readonly #layer = svg('g');
  readonly #preview = svg('g', { class: 'preview' });

  constructor(track: Track) {
    this.element = drawTrack(track);
    this.element.append(this.#layer);
  }

  render(state: RaceState, { pens, onPick }: BoardMoves): void {
    this.#preview.replaceChildren();
    this.#layer.replaceChildren(
      ...state.cars.map((car, i) => this.#trail(car.path, pens[i]!)),
      this.#preview,
      ...state.cars.map((car, i) => this.#car(car.pos, i, pens[i]!, i === state.current && !isOver(state))),
    );
    if (!onPick) return;
    const car = state.cars[state.current]!;
    const pen = pens[state.current]!;
    this.#layer.append(...moveOptions(state).map((option) => this.#option(option, car.pos, pen, onPick)));
  }

  #trail(steps: RaceState['cars'][number]['path'], pen: string): SVGElement {
    const group = svg('g', { stroke: pen, fill: pen });
    for (const step of steps) {
      if (step.kind === 'move') {
        group.append(
          svg('line', { x1: step.from.x, y1: step.from.y, x2: step.to.x, y2: step.to.y, class: 'trail' }),
          svg('circle', { cx: step.from.x, cy: step.from.y, r: 0.14, stroke: 'none' }),
        );
      } else {
        const { x, y } = step.hit ?? step.from;
        group.append(
          svg('line', { x1: step.from.x, y1: step.from.y, x2: x, y2: y, class: 'trail crashed' }),
          svg('path', { d: `M${x - 0.4} ${y - 0.4}l.8 .8m0 -.8l-.8 .8`, class: 'hit' }),
        );
      }
    }
    return group;
  }

  #car(pos: Point, player: number, pen: string, active: boolean): SVGElement {
    const group = svg('g', { transform: `translate(${pos.x} ${pos.y})`, class: 'car' });
    if (active) group.append(svg('circle', { r: 0.72, class: 'halo', stroke: pen }));
    const label = svg('text', { y: 0.24 });
    label.textContent = String(player + 1);
    group.append(svg('circle', { r: 0.44, fill: pen }), label);
    return group;
  }

  #option(option: MoveOption, from: Point, pen: string, onPick: (accel: Accel) => void): SVGElement {
    const { to, kind, accel } = option;
    const group = svg('g', { transform: `translate(${to.x} ${to.y})`, class: `option ${kind}`, 'data-accel': `${accel.x},${accel.y}` });
    const title = svg('title');
    title.textContent = { safe: 'Move here', crash: 'This hits a wall', blocked: 'Another car is in the way' }[kind];
    group.append(title, svg('rect', { x: -0.5, y: -0.5, width: 1, height: 1, class: 'target' }));
    if (kind === 'safe') group.append(svg('circle', { r: 0.3, fill: '#fff', stroke: pen, class: 'dot' }));
    if (kind === 'crash') group.append(svg('path', { d: 'M-.24 -.24.24 .24M.24 -.24-.24 .24', class: 'cross' }));
    if (kind === 'blocked') group.append(svg('circle', { r: 0.62, class: 'bar' }));
    if (kind === 'blocked') return group;

    group.addEventListener('click', () => onPick(accel));
    group.addEventListener('pointerenter', () => {
      const vel = { x: to.x - from.x, y: to.y - from.y };
      this.#preview.replaceChildren(
        svg('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, stroke: kind === 'crash' ? '#111' : pen, class: 'planned' }),
      );
      // Where the car can go the turn after, which is what decides whether it can still brake in time.
      if (kind === 'safe') {
        this.#preview.append(
          svg('rect', { x: to.x + vel.x - 1.3, y: to.y + vel.y - 1.3, width: 2.6, height: 2.6, rx: 0.3, stroke: pen, class: 'reach' }),
        );
      }
    });
    group.addEventListener('pointerleave', () => this.#preview.replaceChildren());
    return group;
  }
}
