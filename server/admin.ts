import { Accounts } from './accounts.ts';
import { connect } from './database.ts';
import { UserError } from './errors.ts';
import { Store } from './store.ts';

/**
 * Run by the person who hosts the game, to get the first admin account. Everything else is in the game.
 * node server/admin.ts          prints a link that makes a new admin account
 * node server/admin.ts "Name"   makes an account that is already there an admin
 */
const name = process.argv.slice(2).join(' ');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to the database of the game.');
  process.exit(1);
}
const database = await connect(url);
try {
  const accounts = new Accounts(await Store.open(database));
  if (name) {
    await accounts.setAdmin(name, true);
    console.log(`${name} is an admin now. Reload the game to see the invites.`);
  } else {
    const { link } = await accounts.invite('Admin', true);
    console.log(`Open this link to create the admin account. It works once, within 7 days:\n\n  ${process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`}/#invite-${link}\n`);
  }
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await database.close();
}
