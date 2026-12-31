import { GARMIN_CODE_LENGTH } from '../../shared/protocol.ts';
import { randomInt } from 'node:crypto';
import { newSession } from '../accounts.ts';
import { AddressLimit } from '../address-limit.ts';
import { UserError } from '../errors.ts';
import { requireAccount, type Handlers, type Live } from './live.ts';

/** How long a watch can show the same code, in milliseconds. */
const CODE_LASTS = 10 * 60_000;

/** Lets a Garmin watch log in without typing a name and a PIN on it: it shows a code, which its owner types in the browser. */
export interface GarminScreens {
  /** The code for a watch, by its secret. It stays the same while it works. */
  readonly garminCode: (device: string) => string;
  /** The watch that shows this code, or null. A code works once. */
  readonly takeGarminCode: (code: string) => string | null;
}

export function garminScreens(): GarminScreens {
  /** By code. */
  const waiting = new Map<string, { readonly device: string; readonly until: number }>();
  const tidy = (): void => {
    for (const [code, { until }] of waiting) if (until <= Date.now()) waiting.delete(code);
  };
  return {
    garminCode: (device) => {
      tidy();
      for (const [code, one] of waiting) if (one.device === device) return code;
      let code: string;
      do code = String(randomInt(10 ** GARMIN_CODE_LENGTH)).padStart(GARMIN_CODE_LENGTH, '0');
      while (waiting.has(code));
      waiting.set(code, { device, until: Date.now() + CODE_LASTS });
      return code;
    },
    takeGarminCode: (code) => {
      tidy();
      const device = waiting.get(code)?.device ?? null;
      waiting.delete(code);
      return device;
    },
  };
}

export const garminMessages = (live: Live): Handlers<'linkGarmin'> => {
  // Guessing the code of somebody else's watch would log that watch in to the guesser's account.
  const wrong = new AddressLimit(20, 60 * 60_000, 'Too many wrong codes from your network. Try again in an hour.');
  return {
    linkGarmin: async (m, by) => {
      const account = requireAccount(by);
      const { address } = by.client;
      wrong.check(address);
      const device = live.takeGarminCode(m.code.replace(/\s/g, ''));
      if (device === null || ![...live.clients].some((c) => c.device === device)) {
        wrong.count(address);
        throw new UserError('No watch shows that code. Open the game on the watch and look again.');
      }
      const session = newSession();
      await live.accounts.logInWatch(account, device, session);
      live.startSession(device, session);
      live.send(by.client, { type: 'garminLinked' });
      return live.identify();
    },
  };
};
