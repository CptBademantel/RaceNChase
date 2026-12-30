import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Store } from './store.ts';

/**
 * Copies the tracks and races of a version that kept them in a SQLite file, once.
 * The file stays as it is, so it also serves as a backup.
 */
export async function importSqlite(store: Store, dataDir: string): Promise<void> {
  const file = join(dataDir, 'race-n-chase.db');
  if (!existsSync(file) || (await store.imports.has('sqlite'))) return;
  const old = new DatabaseSync(file);
  try {
    // The very first versions had no owner column, and so no tracks drawn by players.
    const tracks = old.prepare('SELECT * FROM tracks ORDER BY position, rowid').all();
    const races = old.prepare('SELECT data FROM races ORDER BY updated_at').all();
    await store.together(async (inside) => {
      for (const t of tracks) {
        await inside.tracks.save({ track: JSON.parse(String(t.data)), owner: typeof t.owner === 'string' ? t.owner : null }, Number(t.position));
      }
      for (const r of races) await inside.races.save(JSON.parse(String(r.data)));
      await inside.imports.add('sqlite');
    });
    console.log(`Copied to PostgreSQL: races ${races.length}, drawn tracks ${tracks.filter((t) => typeof t.owner === 'string').length}.`);
  } finally {
    old.close();
  }
}
