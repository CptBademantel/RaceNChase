import { Accounts } from '../server/accounts.ts';
import type { Database } from '../server/database.ts';
import { Store } from '../server/store.ts';

export const PIN = '482915';

/** Makes accounts for the devices that say hello with 1111…, 2222… and so on, which are logged in to them from then on. */
export async function signUp(database: Database, ...names: readonly string[]): Promise<void> {
  const accounts = new Accounts(await Store.open(database));
  for (const [i, name] of names.entries()) await accounts.register(String(i + 1).repeat(32), name, PIN);
}
