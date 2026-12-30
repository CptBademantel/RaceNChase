import { accountOf } from '../accounts.ts';
import type { Client, Live } from './live.ts';

/** How often to look for logins that have ended outside the game, in milliseconds. */
const CHECK_EVERY = 2000;

/** Ends what a browser can do once its login is gone. A new PIN from the person who runs the server comes from another program. */
export interface SessionScreens {
  /** Whether the browser still is who it was. If not, it has been shown what it can see now. */
  readonly isStillLoggedIn: (client: Client) => Promise<boolean>;
  readonly stopChecking: () => void;
}

export function sessionScreens(live: Live): SessionScreens {
  /** Checks all open browsers with a login at once, or only the one given. */
  const areStillLoggedIn = async (which: readonly Client[]): Promise<boolean> => {
    const loggedIn = which.flatMap((c) => (c.session !== null && accountOf(c.token) !== null ? [{ session: c.session, account: accountOf(c.token) }] : []));
    if (loggedIn.length === 0) return true;
    const now = await live.accounts.ofAll(loggedIn.map((c) => c.session));
    if (loggedIn.every((c) => now.get(c.session) === c.account)) return true;
    await live.identify();
    return false;
  };

  // Somebody who only looks on sends nothing that could be refused.
  const timer = setInterval(() => void live.inTurn(async () => void (await areStillLoggedIn([...live.clients]))).catch(live.report), CHECK_EVERY);

  return { isStillLoggedIn: (client) => areStillLoggedIn([client]), stopChecking: () => clearInterval(timer) };
}
