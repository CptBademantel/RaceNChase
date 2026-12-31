import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { startApp } from './app.ts';
import { connect } from './database.ts';
import { operatorFrom } from './operator.ts';

const root = resolve(import.meta.dirname, '..');
const development = process.argv.includes('--dev');
const pageDir = join(root, 'dist');
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);
const dataDir = resolve(process.env.DATA_DIR || join(root, 'data'));

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`PORT must be a number from 0 to 65535, not "${process.env.PORT}".`);
  process.exit(1);
}
if (!development && !existsSync(join(pageDir, 'index.html'))) {
  console.error('The game page has not been built yet. Run "npm run build" first.');
  process.exit(1);
}

/** Anything but the words below stops the start, since a typing error must not open the game to everyone. */
function isOn(name: string): boolean {
  const value = process.env[name] || 'no';
  if (value !== 'yes' && value !== 'no') {
    console.error(`${name} must be "yes" or "no", not "${value}".`);
    process.exit(1);
  }
  return value === 'yes';
}

let operator;
try {
  operator = operatorFrom(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Set DATABASE_URL to a PostgreSQL database, for example postgres://race:race@localhost:5432/race.');
  process.exit(1);
}
const database = await connect(databaseUrl).catch((error: NodeJS.ErrnoException) => {
  console.error(`The database cannot be reached: ${error.message || error.code}`);
  process.exit(1);
});

try {
  const inviteOnly = isOn('INVITE_ONLY');
  const app = await startApp({ port, host, database, dataDir, inviteOnly, behindProxy: isOn('BEHIND_PROXY'), operator, ...(development ? {} : { pageDir }) });
  console.log(`Race n Chase is running.\n  On this machine:  http://localhost:${app.port}`);
  if (inviteOnly) console.log('  Only people with an invite can get in.');
  else if (isOn('BEHIND_PROXY') && !operator) console.log('  It is open to everyone, but has no imprint. See docs/public.md.');
  // Inside a container these would be the container's own addresses, which nobody else can open.
  if (host === '0.0.0.0' && !existsSync('/.dockerenv')) {
    for (const net of Object.values(networkInterfaces()).flat()) {
      if (net?.family === 'IPv4' && !net.internal) console.log(`  On your network:  http://${net.address}:${app.port}`);
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().then(database.close).then(() => process.exit(0)));
  }
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use. Set PORT to a free one, for example 3001.`);
  process.exit(1);
}
