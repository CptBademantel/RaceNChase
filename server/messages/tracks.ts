import type { TrackRequest } from '../../shared/protocol.ts';
import { TRACK_LIMITS, type TrackDraft } from '../../shared/rules/draft.ts';
import type { Point } from '../../shared/rules/geometry.ts';
import type { Zone } from '../../shared/rules/track.ts';
import { isObject, type ParsersOf } from './form.ts';

const toPoint = (v: unknown): Point | null =>
  isObject(v) && Number.isInteger(v.x) && Number.isInteger(v.y) ? { x: v.x as number, y: v.y as number } : null;

function toPoints(v: unknown): Point[] | null {
  if (!Array.isArray(v) || v.length > TRACK_LIMITS.corners) return null;
  const points = v.map(toPoint).filter((p) => p !== null);
  return points.length === v.length ? points : null;
}

function toZone(v: unknown): Zone | null {
  if (!isObject(v)) return null;
  const area = toPoints(v.area);
  const push = toPoint(v.push);
  if (!area) return null;
  if (v.kind === 'turbo') return push && { kind: v.kind, area, push };
  return v.kind === 'oil' || v.kind === 'gravel' ? { kind: v.kind, area } : null;
}

/** Drawings without zones may leave them out. */
function toZones(v: unknown): Zone[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > TRACK_LIMITS.zones) return null;
  const zones = v.map(toZone).filter((z) => z !== null);
  return zones.length === v.length ? zones : null;
}

/** Checks only the form. Whether the drawing makes a track is up to the draft rules. */
function toDraft(v: unknown): TrackDraft | null {
  if (!isObject(v) || typeof v.name !== 'string' || typeof v.width !== 'number' || typeof v.height !== 'number') return null;
  const outer = toPoints(v.outer);
  const inner = toPoints(v.inner);
  const [from, to, ...rest] = toPoints(v.line) ?? [];
  const forward = toPoint(v.forward);
  const zones = toZones(v.zones);
  if (!zones || !outer || !inner || !from || !to || rest.length > 0 || !forward) return null;
  return { name: v.name, width: v.width, height: v.height, outer, inner, line: [from, to], forward, zones };
}

export const tracksParsers: ParsersOf<TrackRequest> = {
  saveTrack: (m) => {
    const draft = toDraft(m.draft);
    return draft && (m.id === null || typeof m.id === 'string') && (m.save === undefined || typeof m.save === 'number')
      ? { type: 'saveTrack', id: m.id, draft, ...(m.save === undefined ? {} : { save: m.save }) }
      : null;
  },
  deleteTrack: (m) => typeof m.id === 'string' ? { type: 'deleteTrack', id: m.id } : null,
};
