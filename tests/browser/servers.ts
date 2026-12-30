import { Accounts } from '../../server/accounts.ts';
import { startApp } from '../../server/app.ts';
import { Store } from '../../server/store.ts';
import { TestDatabase } from '../database.ts';
import { HOST, INVITE_ONLY_PORT, OPEN_PORT } from './player.ts';

// The two servers that the browser tests play on, each with an empty database of its own.

const invited = new TestDatabase();
await startApp({ port: INVITE_ONLY_PORT, host: '127.0.0.1', database: invited, pageDir: 'dist', inviteOnly: true });
const accounts = new Accounts(await Store.open(invited), { inviteOnly: true });
await accounts.register('0'.repeat(32), HOST.name, HOST.pin, (await accounts.invite('', true)).link);

// Comes last, because the tests start as soon as this one answers.
await startApp({ port: OPEN_PORT, host: '127.0.0.1', database: new TestDatabase(), pageDir: 'dist', aiPause: 0 });
