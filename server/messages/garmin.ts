import type { GarminRequest } from '../../shared/protocol.ts';
import type { ParsersOf } from './form.ts';

export const garminParsers: ParsersOf<GarminRequest> = {
  linkGarmin: (m) => typeof m.code === 'string' ? { type: 'linkGarmin', code: m.code } : null,
};
