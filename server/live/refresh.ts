/** The shortest time between two rounds, in milliseconds. */
const PAUSE = 50;
/** On top of that for every open page, so that a full server is not busy with nothing but news. With 300 pages that is 1.5 seconds. */
const PAUSE_PER_PAGE = 5;

/**
 * News that goes to everybody who is online takes a while on a full server. So it happens beside the races instead
 * of holding them up, and once for all that comes together. `work` must only read, since it does not wait for its turn.
 */
export function refresher(work: () => Promise<void>, countPages: () => number, report: (error: unknown) => void): { refresh: () => void; stop: () => Promise<void> } {
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> = Promise.resolve();
  let isStopped = false;
  const refresh = (): void => {
    if (isStopped) return;
    timer ??= setTimeout(() => {
      running = running.then(() => {
        timer = null;
        return work();
      }).catch(report);
    }, PAUSE + PAUSE_PER_PAGE * countPages());
  };
  const stop = (): Promise<void> => {
    isStopped = true;
    clearTimeout(timer ?? undefined);
    return running;
  };
  return { refresh, stop };
}
