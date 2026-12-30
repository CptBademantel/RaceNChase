import type { RaceView } from '../../shared/protocol.ts';
import { isOver, moveOptions, type RaceEvent, type RaceState } from '../../shared/rules/race.ts';
import { zoneAt } from '../../shared/rules/steering.ts';
import { plural } from '../dom.ts';
import { soloResult } from '../ghost.ts';
import { plannerOf } from './moves.ts';

export function describe(view: RaceView, event: RaceEvent): string {
  const name = view.seats[event.player]!.name;
  switch (event.type) {
    case 'crash':
      return `${name} crashed at speed ${event.speed} and misses ${plural(event.missing, 'turn')}.`;
    case 'missed':
      return event.left === 0 ? `${name} missed a turn and is back next round.` : `${name} missed a turn, ${event.left} to go.`;
    case 'lap':
      return `${name} finished lap ${event.laps}.`;
    case 'finish':
      return `${name} crossed the finish line.`;
  }
}

export function headline(view: RaceView, state: RaceState): { title: string; detail: string } {
  if (view.waiting !== null) {
    const missing = view.seats.filter((s) => !s.connected && !s.out).map((s) => s.name);
    return { title: missing.length > 0 ? `Waiting for ${missing.join(' and ')}` : 'Waiting for the others', detail: 'The race starts as soon as everyone is here.' };
  }
  if (isOver(state) && view.solo) return soloResult(view, state);
  if (isOver(state)) {
    const names = state.winners.map((i) => view.seats[i]!.name);
    if (view.walkover?.every((i) => view.seats[i]!.ai)) return { title: 'Race cancelled', detail: `No player is left, so ${names.join(' and ')} ${names.length === 1 ? 'wins' : 'win'}.` };
    if (view.walkover) return { title: `${names[0]} wins`, detail: 'Everyone else is out of the race.' };
    if (state.cars[state.winners[0]!]!.finishedPast === null) return { title: names.length === 1 ? `${names[0]} wins` : 'A draw', detail: 'The car in front of the others when one that is out crossed the line.' };
    return names.length === 1
      ? { title: `${names[0]} wins`, detail: `Finished in ${plural(state.cars[state.winners[0]!]!.turns, 'turn')}.` }
      : { title: 'A draw', detail: `${names.join(' and ')} finished equally far past the line.` };
  }
  const seat = view.seats[state.current]!;
  const finishing = state.cars.some((c) => c.finishedPast !== null);
  const lastRound = finishing ? ' Last round: the car farthest past the line wins.' : '';
  const planner = plannerOf(view, state);
  const plan = planner === null ? '' : view.seats[planner]!.premove ? ' Your next move is planned. Pick it again to cancel.' : ' You can already plan your next move.';
  if (seat.ai) return { title: `${seat.name} is thinking`, detail: `The computer moves in a moment.${plan}${lastRound}` };
  if (!seat.yours) {
    const away = seat.outIn !== null ? ' They have left the race.' : seat.connected ? '' : ' They are disconnected right now.';
    return { title: `${seat.name} is choosing`, detail: `Waiting for their move.${away}${plan}${lastRound}` };
  }
  const options = moveOptions(state);
  const allCrash = options.every((o) => o.kind === 'crash');
  const zone = zoneAt(view.track, state.cars[state.current]!.pos);
  const inZone = !zone ? '' : {
    oil: options.length === 1 ? 'You are sliding on oil and cannot change your speed. ' : '',
    gravel: 'You are in gravel and have to brake down to speed 1. ',
    turbo: 'The turbo pushes you one square further. ',
  }[zone.kind];
  return {
    title: `${seat.name}, your turn`,
    detail: (seat.premoveLost ? 'Another car blocked your planned move. ' : '') + inZone + (allCrash ? 'There is no way to avoid a crash now.' : options.length === 1 ? 'Pick the marked point.' : 'Pick one of the marked points.') + lastRound,
  };
}
