import type { InTurn } from './ai-driver.ts';
import type { Store } from './store.ts';

const DAY = 24 * 60 * 60_000;
/** How long races of guests stay after the last move. */
const GUEST_RACES_LAST = 30 * DAY;
const GUEST_RUNS_LAST = 365 * DAY;

const REPORTS_LAST = 90 * DAY;

/** Clears what guests have left behind, who cannot delete it themselves, and old reports. What belongs to an account stays. */
export async function cleanUp(store: Store, now = Date.now()): Promise<void> {
  await store.races.deleteGuestsBefore(now - GUEST_RACES_LAST);
  await store.reports.deleteBefore(now - REPORTS_LAST);
  await store.runs.deleteGuestsBefore(now - GUEST_RUNS_LAST);
}

/** Does it now and then every few hours. Returns how to stop. */
export function keepClean(store: Store, inTurn: InTurn, report: (error: unknown) => void): () => void {
  const run = (): void => void inTurn(() => cleanUp(store)).catch(report);
  run();
  const timer = setInterval(run, DAY / 4);
  return () => clearInterval(timer);
}
