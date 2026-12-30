import type { GarageRequest } from '../../shared/protocol.ts';
import { CARS, TRAILS } from '../../shared/garage.ts';
import type { ParsersOf } from './form.ts';

export const garageParsers: ParsersOf<GarageRequest> = {
  chooseLook: (m) => {
    const car = CARS.find((c) => c.id === m.car)?.id;
    const trail = TRAILS.find((t) => t.id === m.trail)?.id;
    if ((m.car !== undefined && !car) || (m.trail !== undefined && !trail)) return null;
    return { type: 'chooseLook', ...(car && { car }), ...(trail && { trail }) };
  },
};
