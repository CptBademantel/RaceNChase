import { Accounts } from './accounts.ts';
import { connect } from './database.ts';
import { UserError } from './errors.ts';
import { Store } from './store.ts';

/** Run by the person who hosts the game: node server/reset-pin.ts "Name" */
const name = process.argv.slice(2).join(' ');
const url = process.env.DATABASE_URL;

if (!name || !url) {
  console.error(name ? 'Set DATABASE_URL to the database of the game.' : 'Say whose PIN to reset, for example: node server/reset-pin.ts "Ana"');
  process.exit(1);
}
const database = await connect(url);
try {
  const pin = await new Accounts(await Store.open(database)).resetPin(name);
  console.log(`The new PIN for ${name} is ${pin}. It can be changed in the game.`);
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await database.close();
}
