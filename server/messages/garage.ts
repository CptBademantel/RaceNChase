import type { GarageRequest } from '../../shared/protocol.ts';
import { CARS, PARTS, SLOTS, TRAILS, type PartId } from '../../shared/garage.ts';
import type { ParsersOf } from './form.ts';

const isParts = (v: unknown): v is PartId[] => Array.isArray(v) && v.length <= SLOTS && v.every((id) => PARTS.some((p) => p.id === id));

export const garageParsers: ParsersOf<GarageRequest> = {
  chooseLook: (m) => {
    const car = CARS.find((c) => c.id === m.car)?.id;
    const trail = TRAILS.find((t) => t.id === m.trail)?.id;
    if ((m.car !== undefined && !car) || (m.trail !== undefined && !trail) || (m.parts !== undefined && !isParts(m.parts))) return null;
    return { type: 'chooseLook', ...(car && { car }), ...(trail && { trail }), ...(isParts(m.parts) && { parts: m.parts }) };
  },
  setBuild: (m) => {
    const car = CARS.find((c) => c.id === m.car)?.id;
    return car && isParts(m.parts) && typeof m.seat === 'number' ? { type: 'setBuild', seat: m.seat, car, parts: m.parts } : null;
  },
};
