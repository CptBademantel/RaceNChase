import { acrossLine, finishDraft, lineProblem, shapeProblem, TRACK_LIMITS, wallProblem, zoneProblem, type TrackDraft } from '../shared/rules/draft.ts';
import { isOnWall, locate, polygonEdges, samePoint, type Point, type Polygon } from '../shared/rules/geometry.ts';
import { ACCELS, speedOf } from '../shared/rules/steering.ts';
import { pointIndex, stepsToLine } from '../shared/rules/route.ts';
import { ZONE_KINDS, type Track, type Zone, type ZoneKind } from '../shared/rules/track.ts';
import { parseTrack, toTrackFile } from '../shared/tracks/index.ts';
import { arrowAt } from './board.ts';
import { el, svg } from './dom.ts';
import { gridPath, path } from './shapes.ts';
import { drawZones, ZONE_EFFECTS, ZONE_NAMES } from './zones.ts';

const DRAFT_KEY = 'race-n-chase-drawing';
const UNDO_STEPS = 200;

/** A drawing on its way to becoming a track. */
interface Drawing {
  /** The saved track being changed, or null for a new one. */
  readonly id: string | null;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly outer: Polygon;
  readonly outerClosed: boolean;
  readonly inner: Polygon;
  readonly innerClosed: boolean;
  readonly line: readonly Point[];
  /** Whether the race runs against the direction the editor would pick. */
  readonly reversed: boolean;
  readonly zones: readonly Zone[];
  /** The zone that is being drawn right now. */
  readonly openZone: { readonly kind: ZoneKind; readonly area: Polygon } | null;
}

const EMPTY: Drawing = {
  id: null, name: '', width: 56, height: 34, outer: [], outerClosed: false, inner: [], innerClosed: false, line: [], reversed: false, zones: [], openZone: null,
};

function drawingOf(track: Track, id: string | null): Drawing {
  const { name, width, height, outer, inner, line, forward, zones = [] } = track;
  return { id, name, width, height, outer, outerClosed: true, inner, innerClosed: true, line, reversed: !samePoint(acrossLine(line), forward), zones, openZone: null };
}

/** Clears the unfinished new track that this browser remembers, unless it has changed since this snapshot. */
export function forgetDrawing(snapshot: string): void {
  if (localStorage.getItem(DRAFT_KEY) === snapshot) localStorage.removeItem(DRAFT_KEY);
}

function savedDrawing(): Drawing {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
    if (typeof saved === 'object' && saved !== null) return { ...EMPTY, ...saved };
  } catch {
    // A broken drawing cannot be brought back, so start with an empty sheet.
  }
  return EMPTY;
}

/** The drawing as a draft, once every part of it is there. */
function toDraft(d: Drawing): TrackDraft | null {
  const [from, to] = d.line;
  if (!d.outerClosed || !d.innerClosed || !from || !to) return null;
  const across = acrossLine([from, to]);
  const forward = d.reversed ? { x: -across.x + 0, y: -across.y + 0 } : across;
  return { name: d.name, width: d.width, height: d.height, outer: d.outer, inner: d.inner, line: [from, to], forward, zones: d.zones };
}

/** The eight ways a turbo can push, clockwise. */
const PUSHES: readonly Point[] = ACCELS.filter((a) => speedOf(a) > 0).sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));

/** The way the race goes in the middle of an area, which is where a new turbo should push. */
function raceDirection(draft: TrackDraft, area: Polygon): Point {
  const middle = (key: 'x' | 'y'): number => Math.round(area.reduce((sum, p) => sum + p[key], 0) / area.length);
  const at = { x: middle('x'), y: middle('y') };
  const result = finishDraft({ ...draft, name: 'New', zones: [] }, 'new');
  if ('track' in result) {
    const steps = stepsToLine(result.track);
    // Straight ways go first, because several ways are often equally short.
    const ways = [...PUSHES].sort((a, b) => Math.abs(a.x) + Math.abs(a.y) - Math.abs(b.x) - Math.abs(b.y))
      .map((push) => ({ push, count: steps[pointIndex(result.track, { x: at.x + push.x, y: at.y + push.y })] ?? Infinity }));
    const best = ways.reduce((a, b) => (b.count < a.count ? b : a));
    if (best.count < Infinity) return best.push;
  }
  return { x: Math.sign(draft.forward.x), y: Math.sign(draft.forward.y) };
}

/** Every grid point that lies on a wall. */
function wallPoints(wall: Polygon): Point[] {
  const points = new Map<string, Point>();
  for (const [a, b] of polygonEdges(wall)) {
    for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) {
      for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) {
        if (isOnWall({ x, y }, [a, b])) points.set(`${x},${y}`, { x, y });
      }
    }
  }
  return [...points.values()];
}

/** The points where the start line may begin, or end once it has begun. */
function lineSpots(d: Drawing): Point[] {
  const [from] = d.line;
  if (!from) return [...wallPoints(d.outer), ...wallPoints(d.inner)];
  return wallPoints(isOnWall(from, d.outer) ? d.inner : d.outer).filter((to) => lineProblem([from, to], d.outer, d.inner) === null);
}

/** What a corner belongs to. */
type Part = 'outer' | 'inner' | 'zone';

export interface EditorActions {
  readonly onSave: (id: string | null, draft: TrackDraft) => void;
  readonly onClose: () => void;
}

/** The page for drawing a track: the paper on the left, tools on the right. */
export class Editor {
  readonly paper: SVGSVGElement;
  readonly tools: HTMLElement;
  readonly #actions: EditorActions;
  readonly #layer = svg('g');
  readonly #cursor = svg('g', { class: 'cursor' });
  readonly #step = el('div', { className: 'headline', role: 'status' });
  readonly #problem = el('p', { className: 'problem', role: 'alert' });
  readonly #name = el('input', { id: 'track-name', maxLength: TRACK_LIMITS.name, autocomplete: 'off' });
  readonly #width = el('input', { id: 'track-width', type: 'number', min: String(TRACK_LIMITS.minSize), max: String(TRACK_LIMITS.maxWidth) });
  readonly #height = el('input', { id: 'track-height', type: 'number', min: String(TRACK_LIMITS.minSize), max: String(TRACK_LIMITS.maxHeight) });
  readonly #buttons = el('div', { className: 'buttons' });
  readonly #finish = el('div', { className: 'buttons' });
  #drawing: Drawing;
  #undo: Drawing[] = [];
  #spots: Point[] = [];
  #drag: { part: Part; index: number; before: Drawing } | null = null;
  /** The zone whose corners can be dragged, by its place in the list. */
  #chosen: number | null = null;

  /** Changes the given track, or carries on with this browser's unfinished new one. */
  constructor(track: Track | null, actions: EditorActions) {
    this.#actions = actions;
    this.#drawing = track ? drawingOf(track, track.id) : savedDrawing();
    this.paper = svg('svg', { class: 'board paper' }, this.#layer, this.#cursor);
    this.paper.addEventListener('pointerdown', (e) => this.#press(e));
    this.paper.addEventListener('pointermove', (e) => this.#move(e));
    this.paper.addEventListener('pointerup', () => this.#release());
    this.paper.addEventListener('pointercancel', () => this.#release());
    this.paper.addEventListener('pointerleave', () => this.#cursor.replaceChildren());

    this.#name.oninput = () => this.#replace({ ...this.#drawing, name: this.#name.value });
    const resize = (): void => {
      const size = (input: HTMLInputElement, corners: number[], max: number): number =>
        Math.min(max, Math.max(TRACK_LIMITS.minSize, ...corners, Math.round(Number(input.value)) || 0));
      const { outer, inner, zones, openZone } = this.#drawing;
      const all = [...outer, ...inner, ...zones.flatMap((z) => z.area), ...(openZone?.area ?? [])];
      this.#change({
        ...this.#drawing,
        width: size(this.#width, all.map((p) => p.x), TRACK_LIMITS.maxWidth),
        height: size(this.#height, all.map((p) => p.y), TRACK_LIMITS.maxHeight),
      });
    };
    this.#width.onchange = resize;
    this.#height.onchange = resize;

    this.tools = el('aside', { className: 'side' },
      this.#step,
      this.#problem,
      this.#buttons,
      el('div', { className: 'field' }, el('label', { htmlFor: 'track-name', textContent: 'Name' }), this.#name),
      el('div', { className: 'field size' },
        el('label', { htmlFor: 'track-width', textContent: 'Width' }), this.#width,
        el('label', { htmlFor: 'track-height', textContent: 'Height' }), this.#height),
      this.#finish);
    this.#render();
  }

  /** The drawing as it is now, to find out later whether it has changed. */
  get snapshot(): string {
    return JSON.stringify(this.#drawing);
  }

  undo(): void {
    const last = this.#undo.pop();
    if (last) this.#replace(last);
  }

  // ---------- Changing the drawing

  /** Changes the drawing in a way that Undo can take back. */
  #change(next: Drawing): void {
    this.#undo.push(this.#drawing);
    if (this.#undo.length > UNDO_STEPS) this.#undo.shift();
    this.#replace(next);
  }

  #replace(next: Drawing): void {
    this.#drawing = next;
    if (this.#chosen !== null && (this.#chosen >= next.zones.length || next.openZone)) this.#chosen = null;
    if (next.id === null) localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    this.#render();
  }

  /** The wall that is being drawn right now, if any. */
  #openWall(): 'outer' | 'inner' | null {
    return !this.#drawing.outerClosed ? 'outer' : !this.#drawing.innerClosed ? 'inner' : null;
  }

  #closeWall(wall: 'outer' | 'inner'): void {
    const problem = wallProblem(wall, this.#drawing[wall]);
    if (problem) return this.#say(problem);
    this.#change({ ...this.#drawing, [`${wall}Closed`]: true });
  }

  #closeZone(): void {
    const { openZone, zones } = this.#drawing;
    const draft = toDraft(this.#drawing);
    if (!openZone || !draft) return;
    const { kind, area } = openZone;
    const zone: Zone = kind === 'turbo' ? { kind, area, push: raceDirection(draft, area) } : { kind, area };
    const problem = zoneProblem(zone);
    if (problem) return this.#say(problem);
    this.#chosen = zones.length;
    this.#change({ ...this.#drawing, zones: [...zones, zone], openZone: null });
  }

  #choose(zone: number | null): void {
    if (this.#chosen === zone) return;
    this.#chosen = zone;
    this.#render();
  }

  #place(p: Point): void {
    const d = this.#drawing;
    if (d.openZone) {
      const { kind, area } = d.openZone;
      if (area.length >= 3 && samePoint(area[0]!, p)) return this.#closeZone();
      if (area.some((c) => samePoint(c, p))) return;
      if (area.length >= TRACK_LIMITS.zoneCorners) return this.#say(`A zone can have at most ${TRACK_LIMITS.zoneCorners} corners. Close it now.`);
      return this.#change({ ...d, openZone: { kind, area: [...area, p] } });
    }
    const wall = this.#openWall();
    if (wall) {
      const corners = d[wall];
      if (corners.length >= 3 && samePoint(corners[0]!, p)) return this.#closeWall(wall);
      if (corners.some((c) => samePoint(c, p))) return;
      if (corners.length >= TRACK_LIMITS.corners) return this.#say(`A wall can have at most ${TRACK_LIMITS.corners} corners. Close it now.`);
      return this.#change({ ...d, [wall]: [...corners, p] });
    }
    if (d.line.length < 2 && this.#spots.some((s) => samePoint(s, p))) this.#change({ ...d, line: [...d.line, p] });
  }

  // ---------- Pointer

  #pointAt(event: PointerEvent): { x: number; y: number; grid: Point } {
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(this.paper.getScreenCTM()!.inverse());
    const clamp = (v: number, max: number): number => Math.min(max, Math.max(0, Math.round(v)));
    return { x: at.x, y: at.y, grid: { x: clamp(at.x, this.#drawing.width), y: clamp(at.y, this.#drawing.height) } };
  }

  /** The start line snaps to the nearest allowed point, because on slanted walls those are rare. */
  #target(at: { x: number; y: number; grid: Point }): Point | null {
    if (this.#openWall() || this.#drawing.openZone) return at.grid;
    if (this.#drawing.line.length === 2) return null;
    let best: Point | null = null;
    let bestDistance = 2;
    for (const s of this.#spots) {
      const distance = Math.hypot(s.x - at.x, s.y - at.y);
      if (distance < bestDistance) [best, bestDistance] = [s, distance];
    }
    return best;
  }

  /** The corners of a wall or of the chosen zone. */
  #corners(part: Part): Polygon {
    if (part !== 'zone') return this.#drawing[part];
    return this.#chosen === null ? [] : this.#drawing.zones[this.#chosen]!.area;
  }

  #cornerAt(at: { x: number; y: number }): { part: Part; index: number } | null {
    for (const part of ['zone', 'outer', 'inner'] as const) {
      if (part !== 'zone' && !this.#drawing[`${part}Closed`]) continue;
      const index = this.#corners(part).findIndex((c) => Math.hypot(c.x - at.x, c.y - at.y) < 0.7);
      if (index >= 0) return { part, index };
    }
    return null;
  }

  #press(event: PointerEvent): void {
    if (event.button !== 0) return;
    const at = this.#pointAt(event);
    // While the start line or a zone is being placed a click on a corner belongs to that.
    const placingLine = !this.#openWall() && this.#drawing.line.length < 2;
    const corner = placingLine || this.#drawing.openZone ? null : this.#cornerAt(at);
    if (corner) {
      this.#drag = { ...corner, before: this.#drawing };
      this.paper.setPointerCapture(event.pointerId);
      return;
    }
    const target = this.#target(at);
    if (target) this.#place(target);
    else {
      const zone = this.#drawing.zones.findLastIndex((z) => locate(at.grid.x, at.grid.y, 1, z.area) !== 'outside');
      this.#choose(zone < 0 ? null : zone);
    }
    this.#showCursor(this.#target(at));
  }

  #move(event: PointerEvent): void {
    const at = this.#pointAt(event);
    if (!this.#drag) return this.#showCursor(this.#target(at));
    const { part, index } = this.#drag;
    if (samePoint(this.#corners(part)[index]!, at.grid)) return;
    const corners = this.#corners(part).with(index, at.grid);
    this.#replace(part === 'zone' ? this.#withZone({ area: corners }) : { ...this.#drawing, [part]: corners });
  }

  /** The drawing with a change to the chosen zone. */
  #withZone(change: { readonly area: Polygon } | { readonly push: Point }): Drawing {
    const { zones } = this.#drawing;
    return { ...this.#drawing, zones: zones.map((z, i) => (i === this.#chosen ? { ...z, ...change } : z)) };
  }

  #release(): void {
    if (!this.#drag) return;
    const { before } = this.#drag;
    this.#drag = null;
    if (before === this.#drawing) return;
    this.#undo.push(before);
    // A start line that no longer reaches both walls has to be drawn again.
    const [from, to] = this.#drawing.line;
    const loose = from && to && lineProblem([from, to], this.#drawing.outer, this.#drawing.inner) !== null;
    this.#replace(loose ? { ...this.#drawing, line: [] } : this.#drawing);
  }

  #showCursor(p: Point | null): void {
    if (!p) return this.#cursor.replaceChildren();
    const wall = this.#openWall();
    const { openZone, line } = this.#drawing;
    const from = wall ? this.#drawing[wall].at(-1) : openZone ? openZone.area.at(-1) : line[0];
    this.#cursor.replaceChildren(
      ...(from ? [svg('line', { x1: from.x, y1: from.y, x2: p.x, y2: p.y, class: 'planned' })] : []),
      svg('circle', { cx: p.x, cy: p.y, r: 0.4, class: 'mark' }));
  }

  // ---------- Drawing it all

  #say(problem: string): void {
    this.#problem.textContent = problem;
  }

  #render(): void {
    const d = this.#drawing;
    const wall = this.#openWall();
    const draft = toDraft(d);
    this.paper.setAttribute('viewBox', `0 0 ${d.width} ${d.height}`);
    this.#spots = !wall && d.line.length < 2 ? lineSpots(d) : [];

    const corners = (points: Polygon, closed: boolean): SVGElement[] =>
      points.map((p, i) => svg('circle', { cx: p.x, cy: p.y, r: !closed && i === 0 ? 0.55 : 0.35, class: closed ? 'corner movable' : 'corner' }));
    const outline = (points: Polygon, closed: boolean): SVGElement =>
      svg('path', { d: points.length > 1 ? path(points).slice(0, closed ? undefined : -1) : '', class: 'wall' });
    const chosen = this.#chosen === null ? null : d.zones[this.#chosen]!;
    const [from, to] = d.line;
    const line = { x1: from?.x ?? 0, y1: from?.y ?? 0, x2: to?.x ?? 0, y2: to?.y ?? 0 };
    this.#layer.replaceChildren(
      ...(d.outerClosed ? [svg('path', { d: path(d.outer) + (d.innerClosed ? path(d.inner) : ''), class: 'surface', 'fill-rule': 'evenodd' })] : []),
      drawZones(d.zones, draft ? { 'clip-path': 'url(#drawn-track)' } : {}),
      svg('clipPath', { id: 'drawn-track' }, svg('path', { d: draft ? path(d.outer) + path(d.inner) : '', 'clip-rule': 'evenodd' })),
      svg('path', { d: gridPath(d.width, d.height), class: 'grid' }),
      ...(draft ? [arrowAt(draft.line, draft.forward), svg('line', { ...line, class: 'line-base' }), svg('line', { ...line, class: 'line-dash' })] : []),
      outline(d.outer, d.outerClosed),
      outline(d.inner, d.innerClosed),
      ...corners(d.outer, d.outerClosed),
      ...corners(d.inner, d.innerClosed),
      ...(chosen ? [svg('path', { d: path(chosen.area), class: 'zone-chosen' }), ...corners(chosen.area, true)] : []),
      ...(d.openZone ? [outline(d.openZone.area, false), ...corners(d.openZone.area, false)] : []),
      ...this.#spots.map((p) => svg('circle', { cx: p.x, cy: p.y, r: 0.22, class: 'spot' })),
      ...(from && !to ? [svg('circle', { cx: from.x, cy: from.y, r: 0.4, class: 'mark' })] : []));

    const [title, detail] = this.#instructions(wall);
    this.#step.replaceChildren(el('h1', { textContent: title }), el('p', { textContent: detail }));
    // The name is asked for when saving, so it is no reason to complain while drawing.
    this.#say((draft && shapeProblem({ ...draft, name: draft.name.trim() || 'New' })) ?? (from && !to && this.#spots.length === 0 ? 'No start line fits from there. Undo and pick another point.' : ''));

    if (this.#name.value !== d.name) this.#name.value = d.name;
    this.#width.value = String(d.width);
    this.#height.value = String(d.height);
    this.#renderButtons(wall, draft);
  }

  #instructions(wall: 'outer' | 'inner' | null): [string, string] {
    const d = this.#drawing;
    if (wall) {
      const started = d[wall].length >= 3;
      return [
        wall === 'outer' ? '1. Draw the outer wall' : '2. Draw the inner wall',
        started ? 'Click the first corner again to close the wall.' : `Click the paper to place corners${wall === 'inner' ? ' inside the outer wall' : ''}.`,
      ];
    }
    if (d.line.length === 0) return ['3. Place the start line', 'Pick one of the dots on a wall, then one on the other wall.'];
    if (d.line.length === 1) return ['3. Place the start line', 'Now pick a dot on the other wall.'];
    if (d.openZone) {
      const { kind, area } = d.openZone;
      return [`Draw the ${kind} zone`, area.length >= 3 ? 'Click the first corner again to close the zone.' : 'Click the paper to place its corners. It may reach over the walls.'];
    }
    const chosen = this.#chosen === null ? null : d.zones[this.#chosen]!;
    if (chosen) return [`${ZONE_NAMES[chosen.kind]} zone`, `${ZONE_NAMES[chosen.kind]} ${ZONE_EFFECTS[chosen.kind]}. Drag its corners to change it, or click beside it to go on.`];
    return ['4. Name it and save', 'Drag a corner to change a wall. The arrow shows which way the race goes. You can add oil, gravel and turbo zones, and click a zone to change it.'];
  }

  #renderButtons(wall: 'outer' | 'inner' | null, draft: TrackDraft | null): void {
    const d = this.#drawing;
    const button = (text: string, run: () => void, className = ''): HTMLButtonElement => {
      const b = el('button', { type: 'button', textContent: text, className });
      b.onclick = run;
      return b;
    };
    const chosen = this.#chosen === null ? null : d.zones[this.#chosen]!;
    const undo = button('Undo', () => this.undo());
    undo.disabled = this.#undo.length === 0;
    if (d.openZone) {
      this.#buttons.replaceChildren(
        ...(d.openZone.area.length >= 3 ? [button('Close zone', () => this.#closeZone(), 'primary')] : []),
        undo,
        button('Cancel zone', () => this.#change({ ...d, openZone: null })));
    } else this.#buttons.replaceChildren(...[
      wall && d[wall].length >= 3 && button('Close wall', () => this.#closeWall(wall), 'primary'),
      undo,
      ...(draft && d.zones.length < TRACK_LIMITS.zones ? ZONE_KINDS.map((kind) => button(`Add ${kind}`, () => this.#change({ ...d, openZone: { kind, area: [] } }))) : []),
      chosen?.kind === 'turbo' && button('Turn arrows', () => this.#change(this.#withZone({ push: PUSHES[(PUSHES.findIndex((p) => samePoint(p, chosen.push)) + 1) % PUSHES.length]! }))),
      chosen && button(`Remove this ${chosen.kind}`, () => {
        this.#chosen = null;
        this.#change({ ...d, zones: d.zones.filter((z) => z !== chosen) });
      }),
      draft && button('Reverse direction', () => this.#change({ ...d, reversed: !d.reversed })),
      d.line.length > 0 && button('Move start line', () => this.#change({ ...d, line: [] })),
      d.innerClosed && button('Redraw inner wall', () => this.#change({ ...d, inner: [], innerClosed: false, line: [] })),
      d.outer.length > 0 && button('Start over', () => this.#change({ ...EMPTY, id: d.id, name: d.name, width: d.width, height: d.height })),
    ].filter((b) => b !== null && b !== false));

    const save = button(d.id ? 'Save changes' : 'Save track', () => {
      const result = this.#finished();
      if (result) this.#actions.onSave(d.id, toDraft(d)!);
    }, 'primary');
    save.disabled = !draft || d.openZone !== null;
    const download = button('Save as file', () => {
      const track = this.#finished();
      if (track) this.#download(track);
    });
    download.disabled = !draft || d.openZone !== null;
    this.#finish.replaceChildren(
      save, download,
      button('Open file', () => this.#openFile()),
      button('Back', this.#actions.onClose, 'quiet'));
  }

  /** The finished track, or null after saying what is missing. */
  #finished(): Track | null {
    const draft = toDraft(this.#drawing);
    if (!draft) return null;
    const result = finishDraft(draft, this.#drawing.id ?? 'drawn');
    if ('track' in result) return result.track;
    this.#say(result.problem);
    if (!draft.name.trim()) this.#name.focus();
    return null;
  }

  #download(track: Track): void {
    const url = URL.createObjectURL(new Blob([JSON.stringify(toTrackFile(track))], { type: 'application/json' }));
    el('a', { href: url, download: `${track.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'track'}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  #openFile(): void {
    const input = el('input', { type: 'file', accept: '.json,application/json' });
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const track = parseTrack(JSON.parse(await file.text()));
        const problem = shapeProblem(track);
        if (problem) return this.#say(`That file cannot be used. ${problem}`);
        this.#change(drawingOf(track, this.#drawing.id));
      } catch {
        this.#say('That file is not a Race n Chase track.');
      }
    };
    input.click();
  }
}
