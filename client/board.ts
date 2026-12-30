import type { CarColor } from '../shared/protocol.ts';
import type { Point, Polygon } from '../shared/rules/geometry.ts';
import { isOver, moveOptions, type Accel, type MoveOption, type RaceState } from '../shared/rules/race.ts';
import type { Track } from '../shared/rules/track.ts';
import { svg } from './dom.ts';

/** Gives an element and everything in it the pen of a car. The theme decides what each color looks like. */
export const penStyle = (color: CarColor): string => `--pen:var(--car-${color})`;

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

let clips = 0;

/** The paper, track and start line, which stay the same for the whole race. */
export function drawTrack(track: Track): SVGSVGElement {
  const { width, height, outer, inner, forward } = track;
  const [s, e] = track.line;
  const surface = path(outer) + path(inner);
  const line = { x1: s.x, y1: s.y, x2: e.x, y2: e.y };
  // The grid only shows between the walls. Several tracks can be on one page, so each needs its own id.
  const clip = `on-track-${clips++}`;
  return svg(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, class: 'board' },
    svg('clipPath', { id: clip }, svg('path', { d: surface, 'clip-rule': 'evenodd' })),
    svg('path', { d: surface, class: 'surface', 'fill-rule': 'evenodd' }),
    svg('path', { d: gridPath(width, height), class: 'grid', 'clip-path': `url(#${clip})` }),
    arrowAt(track.line, forward),
    svg('line', { ...line, class: 'line-base' }),
    svg('line', { ...line, class: 'line-dash' }),
    svg('path', { d: surface, class: 'wall' }),
  );
}

export interface BoardMoves {
  /** The color of each car, by seat. */
  readonly colors: readonly CarColor[];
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

  render(state: RaceState, { colors, onPick }: BoardMoves): void {
    this.#preview.replaceChildren();
    this.#layer.replaceChildren(
      ...state.cars.map((car, i) => this.#trail(car.path, colors[i]!)),
      this.#preview,
      ...state.cars.map((car, i) => this.#car(car.pos, i, colors[i]!, i === state.current && !isOver(state))),
    );
    if (!onPick) return;
    const car = state.cars[state.current]!;
    const color = colors[state.current]!;
    this.#layer.append(...moveOptions(state).map((option) => this.#option(option, car.pos, color, onPick)));
  }

  #trail(steps: RaceState['cars'][number]['path'], color: CarColor): SVGElement {
    const group = svg('g', { class: 'trails', style: penStyle(color) });
    for (const step of steps) {
      if (step.kind === 'move') {
        group.append(
          svg('line', { x1: step.from.x, y1: step.from.y, x2: step.to.x, y2: step.to.y, class: 'trail' }),
          svg('circle', { cx: step.from.x, cy: step.from.y, r: 0.14, class: 'trail-point' }),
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

  #car(pos: Point, player: number, color: CarColor, active: boolean): SVGElement {
    const group = svg('g', { transform: `translate(${pos.x} ${pos.y})`, class: 'car', style: penStyle(color) });
    if (active) group.append(svg('circle', { r: 0.72, class: 'halo' }));
    const label = svg('text', { y: 0.24 });
    label.textContent = String(player + 1);
    group.append(svg('circle', { r: 0.44, class: 'car-body' }), label);
    return group;
  }

  #option(option: MoveOption, from: Point, color: CarColor, onPick: (accel: Accel) => void): SVGElement {
    const { to, kind, accel } = option;
    const group = svg('g', { transform: `translate(${to.x} ${to.y})`, class: `option ${kind}`, style: penStyle(color), 'data-accel': `${accel.x},${accel.y}` });
    const title = svg('title');
    title.textContent = { safe: 'Move here', crash: 'This hits a wall', blocked: 'Another car is in the way' }[kind];
    group.append(title, svg('rect', { x: -0.5, y: -0.5, width: 1, height: 1, class: 'target' }));
    if (kind === 'safe') group.append(svg('circle', { r: 0.3, class: 'dot' }));
    if (kind === 'crash') group.append(svg('path', { d: 'M-.24 -.24.24 .24M.24 -.24-.24 .24', class: 'cross' }));
    if (kind === 'blocked') group.append(svg('circle', { r: 0.62, class: 'bar' }));
    if (kind === 'blocked') return group;

    group.addEventListener('click', () => onPick(accel));
    group.addEventListener('pointerenter', () => {
      const vel = { x: to.x - from.x, y: to.y - from.y };
      this.#preview.setAttribute('style', penStyle(color));
      this.#preview.replaceChildren(
        svg('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: kind === 'crash' ? 'planned crashing' : 'planned' }),
      );
      // Where the car can go the turn after, which is what decides whether it can still brake in time.
      if (kind === 'safe') {
        this.#preview.append(
          svg('rect', { x: to.x + vel.x - 1.3, y: to.y + vel.y - 1.3, width: 2.6, height: 2.6, rx: 0.3, class: 'reach' }),
        );
      }
    });
    group.addEventListener('pointerleave', () => this.#preview.replaceChildren());
    return group;
  }
}
