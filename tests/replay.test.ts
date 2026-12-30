import { describe, expect, it } from 'vitest';
import { isOver, moveOptions, replay, startRace, playMove, type Accel } from '../shared/rules/race.ts';
import { RaceReplay, RaceReplays } from '../shared/rules/replay.ts';
import { builtInTracks, firstLoop } from '../shared/tracks/index.ts';

const config = { track: firstLoop, laps: 1, players: 3 };

/** Moves with crashes in them, so that players miss turns. */
function wildRace(): Accel[] {
  let state = startRace(config);
  const moves: Accel[] = [];
  for (let i = 0; i < 80 && !isOver(state); i++) {
    const options = moveOptions(state).filter((o) => o.kind !== 'blocked');
    const { accel } = options[(i * 7) % options.length]!;
    moves.push(accel);
    state = playMove(state, accel);
  }
  return moves;
}

describe('a remembered race', () => {
  const moves = wildRace();
  it('stands where a full replay ends, after every move', () => {
    const race = new RaceReplay();
    expect(replay(config, moves).cars.some((c) => c.path.some((s) => s.kind === 'crash'))).toBe(true);
    for (let n = 0; n <= moves.length; n++) expect(race.of(config, moves.slice(0, n)).state).toEqual(replay(config, moves.slice(0, n)));
    expect(race.of(config, moves).movers).toEqual(moves.map((_, n) => replay(config, moves.slice(0, n)).current));
  });
  it('starts again after an undo, a changed move or another track', () => {
    const race = new RaceReplay();
    race.of(config, moves);
    expect(race.of(config, moves.slice(0, 9)).state).toEqual(replay(config, moves.slice(0, 9)));
    const other = [...moves.slice(0, 3), { x: 0, y: 0 }];
    expect(race.of(config, other).state).toEqual(replay(config, other));
    const elsewhere = { ...config, track: builtInTracks.find((t) => t.id !== firstLoop.id)! };
    expect(race.of(elsewhere, []).state).toEqual(startRace(elsewhere));
  });
  it('is kept apart from the others', () => {
    const races = new RaceReplays();
    races.of('ABCD', config, moves);
    expect(races.of('EFGH', config, moves.slice(0, 4)).state).toEqual(replay(config, moves.slice(0, 4)));
    expect(races.of('ABCD', config, moves).state).toEqual(replay(config, moves));
  });
});
