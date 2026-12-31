import type { CarColor } from '../shared/protocol.ts';
import type { CarId, TrailId } from '../shared/garage.ts';
import type { Point } from '../shared/rules/geometry.ts';
import type { Car, Step } from '../shared/rules/race.ts';
import { svg } from './dom.ts';

// How the cars and trails of the garage look. A car drives to the right around 0, 0, in squares of the grid. It
// stays within the ring around the car that is up, and keeps its middle free for the number. Its color is the
// pen, since that tells the cars apart. styles/garage.css has the shades.

type Shape = readonly [kind: 'body' | 'dark' | 'glass' | 'light', d: string];

/** A box with its middle on the x axis, or the same box on both sides of it. */
const box = (x: number, width: number, height: number, y = 0): string => `M${x} ${y - height / 2}h${width}v${height}h${-width}z`;
const pair = (x: number, width: number, height: number, y: number): string => box(x, width, height, y) + box(x, width, height, -y);

const DRAWINGS: Record<CarId, readonly Shape[]> = {
  classic: [['body', 'M.44 0A.44 .44 0 1 1 -.44 0A.44 .44 0 1 1 .44 0z']],
  buggy: [
    ['dark', pair(-0.54, 0.34, 0.24, 0.4) + pair(0.2, 0.34, 0.24, 0.4)],
    ['body', 'M.5 -.16V.16L.3 .34H-.36L-.5 .2V-.2L-.36 -.34H.3z'],
  ],
  police: [
    ['body', 'M.7 -.26V.26Q.68 .42 .5 .42H-.54Q-.68 .42 -.68 .28V-.28Q-.68 -.42 -.54 -.42H.5Q.68 -.42 .7 -.26z'],
    ['glass', 'M.36 -.34L.46 -.27V.27L.36 .34z'],
    ['light', pair(-0.5, 0.16, 0.27, 0.17)],
  ],
  muscle: [
    ['dark', pair(-0.54, 0.3, 0.14, 0.45) + pair(0.24, 0.28, 0.14, 0.42)],
    ['body', 'M.7 -.3V.3L.56 .42H.1L-.08 .37L-.26 .47H-.64L-.7 .34V-.34L-.64 -.47H-.26L-.08 -.37L.1 -.42H.56z'],
    ['glass', pair(0.46, 0.24, 0.08, 0.1) + pair(-0.7, 0.24, 0.08, 0.1)],
  ],
  rally: [
    ['dark', pair(-0.46, 0.26, 0.14, 0.44) + pair(0.2, 0.26, 0.14, 0.44) + box(-0.72, 0.15, 0.94)],
    ['body', 'M.54 -.4V.4H-.54V-.4z'],
    ['glass', 'M.34 -.32L.43 -.26V.26L.34 .32z'],
    ['light', pair(0.54, 0.14, 0.15, 0.1) + pair(0.54, 0.14, 0.15, 0.3)],
  ],
  pickup: [
    ['body', 'M.7 -.3V.3L.6 .42H-.72V-.42H.6z'],
    ['glass', 'M.38 -.34L.48 -.27V.27L.38 .34z' + box(-0.64, 0.24, 0.62)],
  ],
  formula: [
    ['dark', pair(-0.52, 0.3, 0.2, 0.38) + pair(0.18, 0.26, 0.18, 0.38)],
    ['body', 'M.6 -.08V.08L.3 .2L.1 .34H-.3L-.56 .16V-.16L-.3 -.34H.1L.3 -.2z' + box(0.54, 0.12, 0.72) + box(-0.68, 0.14, 0.72)],
  ],
  rocket: [
    ['light', 'M-.42 -.16L-.7 0L-.42 .16z'],
    ['dark', 'M-.06 -.3L-.52 -.5V-.2zM-.06 .3L-.52 .5V.2z'],
    ['body', 'M.7 0Q.44 .34 .04 .35H-.36L-.46 .2V-.2L-.36 -.35H.04Q.44 -.34 .7 0z'],
  ],
  prototype: [
    ['dark', box(-0.7, 0.16, 0.86) + box(-0.6, 0.3, 0.1)],
    ['body', 'M.6 -.36Q.68 0 .6 .36L.36 .42L.16 .33H-.2L-.34 .42H-.52V-.42H-.34L-.2 -.33H.16L.36 -.42z'],
    ['light', pair(0.46, 0.13, 0.12, 0.28)],
  ],
};

/** The way a car faces, in degrees: where it moved last, or tried to, or else where the race goes. */
export function headingOf({ path }: Car, forward: Point): number {
  const step = path.findLast(({ from, to }) => from.x !== to.x || from.y !== to.y);
  const way = step ? { x: step.to.x - step.from.x, y: step.to.y - step.from.y } : forward;
  return (Math.atan2(way.y, way.x) * 180) / Math.PI;
}

/** A car around 0, 0, without its number. The caller gives it a pen. */
export const drawCar = (id: CarId, heading: number): SVGElement =>
  svg('g', { transform: `rotate(${heading})`, class: 'car-drawing', 'data-car': id }, ...DRAWINGS[id].map(([kind, d]) => svg('path', { d, class: `car-${kind}` })));

/** Only the car, without its number, as wide as a picture in the garage. */
export const drawCarAlone = (id: CarId, color: CarColor): SVGSVGElement =>
  svg('svg', { viewBox: '-2.3 -1 4.6 2', style: `--pen:var(--car-${color})`, 'aria-hidden': 'true' }, svg('g', { class: 'car' }, drawCar(id, 0)));

const STAR = Array.from({ length: 10 }, (_, i) => {
  const angle = (i * Math.PI) / 5;
  const r = i % 2 === 0 ? 0.3 : 0.13;
  return `${i === 0 ? 'M' : 'L'}${(r * Math.sin(angle)).toFixed(3)} ${(-r * Math.cos(angle)).toFixed(3)}`;
}).join('') + 'z';

/** A jagged line that starts and ends exactly on the points. */
function lightning(length: number): string {
  const teeth = Math.max(2, Math.round(length / 0.45));
  return `M0 0${Array.from({ length: teeth - 1 }, (_, i) => `L${(((i + 1) * length) / teeth).toFixed(3)} ${i % 2 === 0 ? -0.16 : 0.16}`).join('')}L${length} 0`;
}

/** One move of a trail. Every design keeps to the straight line between the points and marks where it began. */
export function drawMove(id: TrailId, { from, to }: Pick<Step, 'from' | 'to'>): SVGElement[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const place = `translate(${from.x} ${from.y}) rotate(${(Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI})`;
  const line = (className: string, y = 0): SVGElement => svg('line', { x1: 0, y1: y, x2: length, y2: y, class: `trail ${className}`, transform: place });
  const point = svg('circle', { cx: from.x, cy: from.y, r: 0.14, class: 'trail-point' });
  switch (id) {
    case 'line':
      return [svg('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: 'trail' }), point];
    case 'tires':
      return [line('trail-tire', -0.14), line('trail-tire', 0.14), point];
    case 'ribbon':
      return [line('trail-wide'), line('trail-thin'), point];
    case 'lightning':
      return [svg('path', { d: lightning(length), class: 'trail trail-bolt', transform: place }), point];
    case 'checkered':
      return [line('trail-check', -0.08), line('trail-check trail-check-other', 0.08), point];
    case 'stars':
      return [line('trail-thin'), svg('path', { d: STAR, class: 'trail-point', transform: `translate(${from.x} ${from.y})` })];
  }
}
