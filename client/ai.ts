import type { AiLevel } from '../shared/protocol.ts';

/** Stands next to the name of an AI car, since the name alone could be a person's. */
export const aiLabel = (level: AiLevel): string => `${level} AI`;
