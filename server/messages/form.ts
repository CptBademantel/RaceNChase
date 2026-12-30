import { ZONE_KINDS, type ZoneKind } from '../../shared/rules/track.ts';

export type Fields = Record<string, unknown>;

/** Makes a message of one type from what a browser sent, or null when it is not exactly what the game sends. */
export type ParsersOf<M extends { readonly type: string }> = { readonly [T in M['type']]: (m: Fields) => Extract<M, { readonly type: T }> | null };

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export const isZoneKinds = (v: unknown): v is ZoneKind[] => Array.isArray(v) && v.length <= ZONE_KINDS.length && v.every((k) => ZONE_KINDS.includes(k));
