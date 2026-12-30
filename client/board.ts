import type { CarColor } from '../shared/protocol.ts';
import type { Point, Polygon } from '../shared/rules/geometry.ts';
import { isOver, moveOptions, type Accel, type Car, type MoveOption, type RaceState } from '../shared/rules/race.ts';
import { steer, zoneAt } from '../shared/rules/steering.ts';
import type { Track } from '../shared/rules/track.ts';
import { el, svg } from './dom.ts';
import { drawZones, ZONE_EFFECTS, ZONE_NAMES } from './zones.ts';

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
export function drawTrack(track: Pick<Track, 'width' | 'height' | 'outer' | 'inner' | 'line' | 'forward' | 'zones'>): SVGSVGElement {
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
    drawZones(track.zones ?? [], { 'clip-path': `url(#${clip})` }),
    svg('path', { d: gridPath(width, height), class: 'grid', 'clip-path': `url(#${clip})` }),
    arrowAt(track.line, forward),
    svg('line', { ...line, class: 'line-base' }),
    svg('line', { ...line, class: 'line-dash' }),
    svg('path', { d: surface, class: 'wall' }),
  );
}

export const GHOST_COLOR: CarColor = 'gray';

/** Phones get a board that fills the screen and starts zoomed in on the car. Bigger screens start with the whole track. styles/small-screens.css uses the same condition. */
export const phone = matchMedia('(max-width: 820px), (pointer: coarse) and (max-height: 500px)');

/** Pixels per square when zoomed in, so that neighbouring points are far enough apart for a finger. */
const FINGER = 32;
/** The closest zoom, and the widest one that a phone keeps for the next turn. */
const CLOSEST = 80;
const WIDEST_KEPT = 20;
/** Pixels a finger may slip before a tap becomes a drag. */
const SLIP = 8;
const ZOOM_TIME = 250;
/** How much one pixel of the mouse wheel zooms. Pinching on a touchpad arrives as a wheel with much smaller steps. */
const WHEEL = 0.0015;
const TOUCHPAD_PINCH = 0.01;
/** Pixels per line, for browsers that count the wheel in lines. */
const WHEEL_LINE = 33;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const contains = (outer: Box, inner: Box): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** The box around some points, with some space on every side. */
function around(points: readonly Point[], space: number): Box {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs) - space;
  const y = Math.min(...ys) - space;
  return { x, y, width: Math.max(...xs) + space - x, height: Math.max(...ys) + space - y };
}

/** Where a car can be after its next move, walls and other cars aside. */
const reachOf = (track: Track, pos: Point, vel: Point): Point[] => steer(track, pos, vel).map((s) => ({ x: pos.x + s.vel.x, y: pos.y + s.vel.y }));

/** Where the fingers or the mouse hold the board: the point between them and how far they are apart. */
interface Grip extends Point {
  readonly spread: number;
}

export interface BoardMoves {
  /** The color of each car, by seat. */
  readonly colors: readonly CarColor[];
  /** The car to show destinations for, or null while this device has nothing to pick. */
  readonly mover: number | null;
  /** The destination that is planned for the mover's next turn, when it is not up yet. */
  readonly planned: Accel | null;
  readonly onPick: (accel: Accel) => void;
  /** The car of a saved run, which is only there to look at. */
  readonly ghost: Car | null;
  /** The car to zoom in on, or null for the whole track. */
  readonly follow: number | null;
}

/** Redraws trails, cars and the nine destinations on top of the track. */
export class Board {
  readonly element: SVGSVGElement;
  readonly #track: Track;
  readonly #layer = svg('g');
  readonly #preview = svg('g', { class: 'preview' });
  /** The whole track in small, with a dot per car. Pressing it zooms the board out and back in. */
  readonly map: HTMLButtonElement;
  readonly #dots = svg('g');
  readonly #frame = svg('rect', { class: 'frame' });
  readonly #paper: Box;
  #view: Box;
  /** What has to stay in sight while zoomed in: the followed car and where it can go. */
  #focus: Box | null = null;
  #zoomedOut = !phone.matches;
  /** True once the player has moved the view by hand, until the car moves on. */
  #byHand = false;
  /** Pixels per square, which the player can change by pinching or with the mouse wheel. */
  #zoom = FINGER;
  #animation = 0;
  /** The fingers on the board, or the mouse while its button is down. */
  readonly #fingers = new Map<number, Point>();
  #dragging = false;
  #hadTurn = false;

  constructor(track: Track) {
    this.#track = track;
    this.element = drawTrack(track);
    this.element.append(this.#layer);
    // Otherwise the board would change its height with every zoom.
    this.element.style.aspectRatio = `${track.width} / ${track.height}`;
    this.#paper = this.#view = { x: 0, y: 0, width: track.width, height: track.height };
    const small = drawTrack(track);
    small.classList.add('thumb');
    small.append(this.#dots, this.#frame);
    this.map = el('button', { type: 'button', className: 'map', ariaLabel: 'Show the whole track', title: 'Switch between your car and the whole track' }, small);
    this.map.onclick = () => {
      // After looking around, the first tap leads back to the car.
      this.#zoomedOut = !this.#byHand && !this.#zoomedOut;
      this.#look(true);
    };
    new ResizeObserver(() => this.#look(false)).observe(this.element);
    this.element.addEventListener('pointerdown', (event) => event.button === 0 && this.#touch(event));
    this.element.addEventListener('wheel', (event) => this.#wheel(event), { passive: false });
    this.element.addEventListener('click', (event) => this.#dragging && event.stopPropagation(), true);
  }

  /** Zooms towards the mouse. */
  #wheel(event: WheelEvent): void {
    // With the whole track in sight there is nothing to zoom out of, so the page may scroll.
    if (event.deltaY === 0 || (event.deltaY > 0 && this.#view === this.#paper)) return;
    event.preventDefault();
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * WHEEL_LINE;
    const at = { x: event.clientX, y: event.clientY };
    this.#drag({ ...at, spread: 1 }, { ...at, spread: Math.exp(-pixels * (event.ctrlKey ? TOUCHPAD_PINCH : WHEEL)) });
  }

  /** Follows a finger or the mouse on the board. One moves the paper and two fingers also zoom. */
  #touch(down: PointerEvent): void {
    if (this.#fingers.size === 0) this.#dragging = false;
    this.#fingers.set(down.pointerId, { x: down.clientX, y: down.clientY });
    const listening = new AbortController();
    const { signal } = listening;
    // On the window, because a redraw can take away the element that the finger started on.
    window.addEventListener('pointermove', (event) => {
      if (event.pointerId !== down.pointerId) return;
      const slipped = Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > SLIP;
      if (this.#fingers.size > 1 || slipped) this.#dragging = true;
      if (!this.#dragging) return;
      const before = this.#grip();
      this.#fingers.set(down.pointerId, { x: event.clientX, y: event.clientY });
      this.#drag(before, this.#grip());
    }, { signal });
    const lift = (event: PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return;
      listening.abort();
      this.#fingers.delete(down.pointerId);
    };
    window.addEventListener('pointerup', lift, { signal });
    window.addEventListener('pointercancel', lift, { signal });
  }

  #grip(): Grip {
    const [a, b = a] = [...this.#fingers.values()] as [Point, Point?];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1) };
  }

  /** Moves and zooms the view so that the paper stays under the fingers or the mouse. */
  #drag(before: Grip, after: Grip): void {
    cancelAnimationFrame(this.#animation);
    const { left, top, width, height } = this.element.getBoundingClientRect();
    const fit = (box: Box): number => Math.min(width / box.width, height / box.height);
    const old = fit(this.#view);
    const zoom = Math.min(Math.max(old * (after.spread / before.spread), fit(this.#paper)), CLOSEST);
    if (!phone.matches && zoom <= fit(this.#paper)) {
      this.#byHand = false;
      this.#zoomedOut = true;
      this.#show(this.#paper);
      return this.#mark(this.#paper);
    }
    // The view can have other proportions than the board, which then shows some extra on two sides.
    const x = this.#view.x + (before.x - left - (width - this.#view.width * old) / 2) / old;
    const y = this.#view.y + (before.y - top - (height - this.#view.height * old) / 2) / old;
    const size = { width: width / zoom, height: height / zoom };
    // The middle of the board always shows a part of the paper.
    const keep = (from: number, view: number, paper: number): number => Math.min(Math.max(from, -view / 2), paper - view / 2);
    this.#byHand = true;
    this.#zoomedOut = false;
    this.#zoom = phone.matches ? Math.max(zoom, WIDEST_KEPT) : zoom;
    this.#show({
      x: keep(x - (after.x - left) / zoom, size.width, this.#paper.width),
      y: keep(y - (after.y - top) / zoom, size.height, this.#paper.height),
      ...size,
    });
    this.#mark(this.#view);
  }

  #show(view: Box): void {
    this.#view = view;
    this.element.setAttribute('viewBox', `${view.x} ${view.y} ${view.width} ${view.height}`);
  }

  /** Frames the visible part on the small map, unless that is everything. */
  #mark(view: Box): void {
    for (const [name, value] of Object.entries(view)) this.#frame.setAttribute(name, String(value));
    this.#frame.setAttribute('visibility', view === this.#paper ? 'hidden' : 'visible');
    this.map.disabled = this.#focus === null && !this.#byHand;
    this.map.setAttribute('aria-pressed', String(view === this.#paper));
  }

  /** Moves the visible part of the paper to where it should be now. */
  #look(smooth: boolean): void {
    const zoomed = this.#focus !== null && !this.#zoomedOut;
    this.#byHand = false;
    const from = this.#view;
    const to = zoomed ? this.#closeUp(this.#focus!) : this.#paper;
    cancelAnimationFrame(this.#animation);
    this.#mark(to);
    if (from === to) return;
    const start = performance.now();
    const step = (now: number): void => {
      const t = smooth ? Math.min(Math.max((now - start) / ZOOM_TIME, 0), 1) : 1;
      const at = (key: keyof Box): number => from[key] + (to[key] - from[key]) * t * (2 - t);
      this.#show(t < 1 ? { x: at('x'), y: at('y'), width: at('width'), height: at('height') } : to);
      if (t < 1) this.#animation = requestAnimationFrame(step);
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) smooth = false;
    if (smooth) this.#animation = requestAnimationFrame(step);
    else step(start);
  }

  /** The part of the paper around the focus that fills the board, at the chosen zoom or wider at high speed. */
  #closeUp(focus: Box): Box {
    const { clientWidth, clientHeight } = this.element;
    if (!clientWidth || !clientHeight) return this.#paper;
    const pixels = Math.min(this.#zoom, clientWidth / focus.width, clientHeight / focus.height);
    const width = clientWidth / pixels;
    const height = clientHeight / pixels;
    const place = (from: number, size: number, view: number, paper: number): number => {
      const middle = from + size / 2 - view / 2;
      // Stay on the paper as long as that keeps the focus in sight.
      const onPaper = view >= paper ? (paper - view) / 2 : Math.min(Math.max(middle, 0), paper - view);
      return Math.min(Math.max(onPaper, from + size - view), from);
    };
    return {
      x: place(focus.x, focus.width, width, this.#paper.width),
      y: place(focus.y, focus.height, height, this.#paper.height),
      width,
      height,
    };
  }

  render(state: RaceState, { colors, mover, planned, onPick, ghost, follow }: BoardMoves): void {
    const before = this.#focus;
    const followed = follow === null ? null : state.cars[follow]!;
    this.#focus = followed && around([followed.pos, ...reachOf(this.#track, followed.pos, followed.vel)], 0.8);
    this.#dots.replaceChildren(...state.cars.map((car, i) => svg('circle', { cx: car.pos.x, cy: car.pos.y, r: 1.3, class: 'car-body', style: penStyle(colors[i]!) })));
    if (ghost) this.#dots.prepend(svg('circle', { cx: ghost.pos.x, cy: ghost.pos.y, r: 1.5, class: 'ghost-dot', style: penStyle(GHOST_COLOR) }));
    // While the others move the player can go on looking around, but a new turn never starts with the points out of sight.
    const moved = JSON.stringify(this.#focus) !== JSON.stringify(before);
    const myTurn = mover === state.current;
    const hidden = myTurn && !this.#hadTurn && this.#focus !== null && !contains(this.#view, this.#focus);
    this.#hadTurn = myTurn;
    if (!this.#byHand || moved || hidden) this.#look(true);
    this.#preview.replaceChildren();
    this.#layer.replaceChildren(
      ...(ghost ? [this.#ghost(ghost)] : []),
      ...state.cars.map((car, i) => this.#trail(car.path, colors[i]!)),
      this.#preview,
      ...state.cars.map((car, i) => this.#car(car.pos, i, colors[i]!, i === state.current && !isOver(state))),
    );
    if (mover === null) return;
    const { pos } = state.cars[mover]!;
    const color = colors[mover]!;
    const later = mover !== state.current;
    const options = moveOptions(state, mover);
    const plan = options.find((o) => planned && o.accel.x === planned.x && o.accel.y === planned.y);
    if (plan) this.#layer.append(svg('line', { x1: pos.x, y1: pos.y, x2: plan.to.x, y2: plan.to.y, class: 'planned', style: penStyle(color) }));
    this.#layer.append(...options.map((option) => this.#option(option, pos, color, onPick, later, option === plan)));
  }

  /** A ring that stays visible around a car on the same point. */
  #ghost(car: Car): SVGElement {
    return svg('g', { class: 'ghost', style: penStyle(GHOST_COLOR) },
      this.#trail(car.path, GHOST_COLOR),
      svg('circle', { cx: car.pos.x, cy: car.pos.y, r: 0.62, class: 'ghost-car' }));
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

  #option(option: MoveOption, from: Point, color: CarColor, onPick: (accel: Accel) => void, later: boolean, chosen: boolean): SVGElement {
    const { to, kind, accel } = option;
    const zone = kind === 'crash' ? null : zoneAt(this.#track, to);
    const group = svg('g', { transform: `translate(${to.x} ${to.y})`, class: `option ${kind}${zone ? ` on-${zone.kind}` : ''}${later ? ' later' : ''}${chosen ? ' chosen' : ''}`, style: penStyle(color), 'data-accel': `${accel.x},${accel.y}` });
    const title = svg('title');
    title.textContent = chosen
      ? 'Your planned move. Pick it again to cancel.'
      : { safe: later ? 'Plan to move here' : 'Move here', crash: 'This hits a wall', blocked: later ? 'Another car is in the way right now' : 'Another car is in the way' }[kind]
        + (zone && kind === 'safe' ? `. ${ZONE_NAMES[zone.kind]} ${ZONE_EFFECTS[zone.kind]}` : '');
    group.append(title, svg('rect', { x: -0.5, y: -0.5, width: 1, height: 1, class: 'target' }));
    if (kind === 'safe') group.append(svg('circle', { r: 0.3, class: 'dot' }));
    if (kind === 'crash') group.append(svg('path', { d: 'M-.24 -.24.24 .24M.24 -.24-.24 .24', class: 'cross' }));
    if (kind === 'blocked') group.append(svg('circle', { r: 0.62, class: 'bar' }));
    // By the time a planned move is made, the other car may be gone.
    if (kind === 'blocked' && !later) return group;

    group.addEventListener('click', () => onPick(accel));
    group.addEventListener('pointerenter', () => {
      const vel = { x: to.x - from.x, y: to.y - from.y };
      this.#preview.setAttribute('style', penStyle(color));
      this.#preview.replaceChildren(
        svg('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: kind === 'crash' ? 'planned crashing' : 'planned' }),
      );
      // Where the car can go the turn after, which is what decides whether it can still brake in time.
      if (kind !== 'crash') {
        this.#preview.append(svg('rect', { ...around(reachOf(this.#track, to, vel), 0.3), rx: 0.3, class: 'reach' }));
      }
    });
    group.addEventListener('pointerleave', () => this.#preview.replaceChildren());
    return group;
  }
}
