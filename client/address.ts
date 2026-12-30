import { linkInAddress } from './account.ts';

/** In the address, followed by the id of the track to change, or by "new". */
export const EDITOR = '#draw-';

export const NEW_TOURNAMENT = '#new-tournament';

export const editorInAddress = (): boolean => location.hash.startsWith(EDITOR);
export const codeInAddress = (): string => (editorInAddress() || location.hash === NEW_TOURNAMENT || linkInAddress() ? '' : location.hash.slice(1).toUpperCase());
