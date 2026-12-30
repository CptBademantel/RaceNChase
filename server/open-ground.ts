import { leavesTrackAt, locate, type Point } from '../shared/rules/geometry.ts';
import type { Track } from '../shared/rules/track.ts';

const OFF = 0;
const ON = 1;
const WALL = 2;

const divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b));

/** The squares that a straight line from 0,0 to dx,dy runs through, named by their upper left corner. */
function squaresOn(dx: number, dy: number): Point[] {
  const squares: Point[] = [];
  for (let y = Math.min(0, dy); y < Math.max(0, dy); y++) {
    for (let x = Math.min(0, dx); x < Math.max(0, dx); x++) {
      const sides = [dx * y - dy * x, dx * y - dy * (x + 1), dx * (y + 1) - dy * x, dx * (y + 1) - dy * (x + 1)];
      if (Math.min(...sides) < 0 && Math.max(...sides) > 0) squares.push({ x, y });
    }
  }
  return squares;
}

/**
 * Answers whether a move between two points stays on the track, exactly like
 * `leavesTrackAt`, but many times faster when there are many moves to check.
 * Most squares of the paper lie fully on or fully off the track. Only a move
 * through a square with a wall in it needs the full calculation.
 */
export class OpenGround {
  readonly #track: Track;
  readonly #squares: Uint8Array;
  /** For each move without a grid point on its way: the steps between its squares in the list of all squares. */
  readonly #ways = new Map<number, Int32Array>();

  constructor(track: Track) {
    this.#track = track;
    const { width, height, outer, inner } = track;
    this.#squares = new Uint8Array(width * height).fill(OFF);
    for (const wall of [outer, inner]) {
      wall.forEach((a, i) => {
        const b = wall[(i + 1) % wall.length]!;
        for (const square of squaresOn(b.x - a.x, b.y - a.y)) this.#squares[(a.y + square.y) * width + a.x + square.x] = WALL;
      });
    }
    // Without a wall in between, the next square lies on the same side as the one before.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * width + x;
        if (this.#squares[at] === WALL) continue;
        const isOn = locate(2 * x + 1, 2 * y + 1, 2, outer) === 'inside' && locate(2 * x + 1, 2 * y + 1, 2, inner) === 'outside';
        this.#squares[at] = isOn ? ON : OFF;
      }
    }
  }

  /** Whether the move stays on the track. Both ends have to be on the paper. */
  isClear(x: number, y: number, dx: number, dy: number): boolean {
    const parts = divisor(Math.abs(dx), Math.abs(dy)) || 1;
    const stepX = dx / parts;
    const stepY = dy / parts;
    for (let i = 0; i < parts; i++) if (!this.#isClear(x + i * stepX, y + i * stepY, stepX, stepY)) return false;
    return true;
  }

  #isOn(x: number, y: number): boolean {
    const { width, height } = this.#track;
    return x >= 0 && y >= 0 && x < width && y < height && this.#squares[y * width + x] === ON;
  }

  #isClear(x: number, y: number, dx: number, dy: number): boolean {
    const { width, outer, inner } = this.#track;
    if (dx !== 0 && dy !== 0) {
      const key = dx * 1024 + dy;
      let way = this.#ways.get(key);
      if (!way) this.#ways.set(key, (way = Int32Array.from(squaresOn(dx, dy), (square) => square.y * width + square.x)));
      const start = y * width + x;
      let walls = false;
      for (let i = 0; i < way.length; i++) {
        const square = this.#squares[start + way[i]!];
        if (square === OFF) return false;
        if (square === WALL) walls = true;
      }
      if (!walls) return true;
    } else if (this.#isOn(x + Math.min(dx, 0), y + Math.min(dy, 0)) || this.#isOn(x - (dx === 0 ? 1 : Math.max(-dx, 0)), y - (dy === 0 ? 1 : Math.max(-dy, 0)))) {
      // A move along the lines of the paper is fine when the square on either side is.
      return true;
    }
    return leavesTrackAt({ x, y }, { x: x + dx, y: y + dy }, outer, inner) === null;
  }
}
