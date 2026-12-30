import type { RaceView } from '../../shared/protocol.ts';
import { isOver, speedOf, type RaceState } from '../../shared/rules/race.ts';
import { zoneAt } from '../../shared/rules/steering.ts';
import type { ZoneKind } from '../../shared/rules/track.ts';

/** Something to hear. `side` is where on the board it happens, from -1 on the left to 1 on the right. */
export type Cue = { readonly side: number; /** Whether it is about a car of this device. */ readonly own: boolean } & (
  | { readonly type: 'start' | 'lap' | 'win' | 'lose' }
  | { readonly type: 'drive'; readonly from: number; readonly to: number }
  | { readonly type: 'crash'; readonly speed: number }
  | { readonly type: ZoneKind });

export interface Moment {
  readonly view: RaceView;
  readonly state: RaceState;
}

const MIDDLE = { side: 0, own: true } as const;

/**
 * What there is to hear between two moments of the race on the screen. Nothing when a move was taken back, or when
 * so much has happened that this page must have been away.
 */
export function cuesOf(before: { readonly view: RaceView | null; readonly state: RaceState | null }, { view, state }: Moment): Cue[] {
  const old = before.view;
  const isSame = old?.code === view.code && old.raceNumber === view.raceNumber && old.status !== 'lobby';
  if (!isSame || !before.state) {
    const isNew = old?.code === view.code || (view.solo && old === null);
    return isNew && view.status === 'racing' && view.moves.length === 0 ? [{ type: 'start', ...MIDDLE }] : [];
  }
  const { track } = state.config;
  const cues: Cue[] = [];
  for (const [i, car] of state.cars.entries()) {
    const was = before.state.cars[i]!;
    const step = car.path.at(-1);
    if (!step || car.path.length !== was.path.length + 1) continue;
    const place = { side: (car.pos.x / track.width) * 2 - 1, own: view.seats[i]!.yours };
    const speed = speedOf({ x: step.to.x - step.from.x, y: step.to.y - step.from.y });
    cues.push({ type: 'drive', from: speedOf(was.vel), to: speed, ...place });
    if (step.kind === 'crash') {
      cues.push({ type: 'crash', speed, ...place });
      continue;
    }
    const zone = zoneAt(track, car.pos);
    if (zone && speed > 0) cues.push({ type: zone.kind, ...place });
    if (car.laps > was.laps && car.laps > 0 && !isOver(state)) cues.push({ type: 'lap', ...place });
  }
  if (isOver(state) && !isOver(before.state)) {
    const isPlayer = view.seats.some((s) => s.yours);
    const won = !isPlayer || state.winners.some((i) => view.seats[i]!.yours);
    cues.push({ type: won ? 'win' : 'lose', ...MIDDLE });
  }
  return cues;
}
