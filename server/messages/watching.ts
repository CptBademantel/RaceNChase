import { WATCH_MODES, type WatchRequest } from '../../shared/protocol.ts';
import type { ParsersOf } from './form.ts';

export const watchingParsers: ParsersOf<WatchRequest> = {
  setWatch: (m) => {
    const watch = WATCH_MODES.find((w) => w === m.watch);
    return watch ? { type: 'setWatch', watch } : null;
  },
};
