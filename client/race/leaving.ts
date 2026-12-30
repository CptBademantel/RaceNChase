import type { RaceView } from '../../shared/protocol.ts';
import { isOver, type RaceState } from '../../shared/rules/race.ts';
import { COME_BACK_MINUTES } from '../../shared/rules/leaving.ts';
import { ageOf, countdown } from '../clock.ts';
import { plural } from '../dom.ts';

/** What to tell somebody who leaves a race while they still drive in it, or null when it costs them nothing. */
export function leavingNotice(view: RaceView | null, state: RaceState | null): string | null {
  if (!view || !state || view.status !== 'racing' || isOver(state) || view.solo || view.tournament) return null;
  if (!view.seats.some((s, i) => s.yours && !s.out && state.cars[i]!.finishedPast === null)) return null;
  // While everyone is gone the race waits, unless there are only AI cars left to wait for.
  const others = view.seats.filter((s) => !s.yours && !s.out);
  if (others.length === 0 || (others.some((s) => !s.ai) && others.every((s) => s.ai || s.outIn !== null))) return null;
  return `Come back to race ${view.code} within ${plural(COME_BACK_MINUTES, 'minute')}, or you are out.`;
}

/** A line with a countdown for each player who has left. */
export const missingLines = (view: RaceView): HTMLElement[] =>
  view.seats.flatMap((s) => (s.outIn === null ? [] : [countdown(s.outIn - ageOf(view), (time) => `${s.name} has left and is out in ${time}.`)]));
