import type { Query } from '../database.ts';

/**
 * Changes to tables that are already in use, in order. New tables do not belong here, the list of each feature
 * makes those. The database remembers how many steps it has taken, so each runs once. Never change or remove
 * a step that has been released.
 *
 * A step may only add something the version before can live with: a failed update goes back to
 * the old version, which then runs on the new database.
 */
export const STEPS: readonly string[] = [
  // Friends lists look through all open lobbies for invites. Finished races pile up and would make that slow.
  "CREATE INDEX races_in_lobby ON races (updated_at) WHERE status = 'lobby'",
  // What an account brings along to every device.
  'ALTER TABLE accounts ADD COLUMN theme text, ADD COLUMN zones jsonb',
  // How loud the effects and the music are.
  'ALTER TABLE accounts ADD COLUMN sound jsonb',
  // The upgrades in the car of an account.
  "ALTER TABLE looks ADD COLUMN parts text[] NOT NULL DEFAULT '{}'",
  // When a best run was driven, so that those of guests who never come back can go. The ones from before count from now.
  'ALTER TABLE runs ADD COLUMN saved_at bigint NOT NULL DEFAULT (extract(epoch FROM now()) * 1000)::bigint',
  // Everybody who comes to the start page looks for races of their own, and with many races that would be slow.
  "CREATE INDEX races_by_owner ON races USING gin ((data->'seats') jsonb_path_ops)",
];

/** Any number, as long as nothing else in the database locks the same one. */
const LOCK = 7_223_466;

/** Makes the tables that are missing and takes the steps that this database has not taken yet. Call inside a transaction. */
export async function bringUpToDate(query: Query, tables: readonly string[], steps: readonly string[] = STEPS): Promise<void> {
  // The commands for admins open the database too, and may do so while the game starts.
  await query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
  for (const table of tables) await query(table);
  await query('CREATE TABLE IF NOT EXISTS steps (taken integer PRIMARY KEY)');
  const taken = Number((await query('SELECT max(taken) AS taken FROM steps'))[0]!.taken ?? 0);
  for (const [i, step] of steps.entries()) {
    if (i < taken) continue;
    await query(step);
    await query('INSERT INTO steps (taken) VALUES ($1)', [i + 1]);
  }
}
