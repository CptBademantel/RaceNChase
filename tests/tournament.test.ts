import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { ownerKey, Accounts } from '../server/accounts.ts';
import { guestKey } from '../server/guests.ts';
import { parseMessage } from '../server/messages.ts';
import { Races } from '../server/races.ts';
import { Store, type TournamentRecord } from '../server/store.ts';
import { Tournaments } from '../server/tournaments.ts';
import { Tracks } from '../server/tracks.ts';
import type { ClientMessage, ServerMessage, TournamentView } from '../shared/protocol.ts';
import { zoneKindsOf } from '../shared/rules/track.ts';
import { championshipTable, drawBracket, drawHeats, duelWinner, knockoutTable, nextDuels, type Heat } from '../shared/rules/tournament.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';
import { signUp } from './sign-up.ts';
import { solve } from './solver.ts';

const heat = (cars: (number | null)[], places: (number | null)[] | null = null): Heat => ({ cars, places });
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('the rules', () => {
  it('give points by place, and share a place only when points and wins are the same', () => {
    const table = championshipTable(5, [[heat([0, 1, 2, 3], [1, 2, 3, null])], [heat([4, 0], [1, 2])], [heat([1, 4], [1, null])]]);
    expect(table).toEqual([
      { player: 0, points: 8, wins: 1, place: 1 }, { player: 1, points: 8, wins: 1, place: 1 }, { player: 4, points: 5, wins: 1, place: 3 },
      { player: 2, points: 2, wins: 0, place: 4 }, { player: 3, points: 0, wins: 0, place: 5 },
    ]);
  });
  it('split any number of players into races of nearly the same size', () => {
    for (let n = 2; n <= 16; n++) {
      const heats = drawHeats(range(n), 4, []);
      expect(heats.flatMap((h) => h.cars).sort((a, b) => a! - b!)).toEqual(range(n));
      const sizes = heats.map((h) => h.cars.length);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(4);
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(2);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    }
  });
  it('give everyone a free pass before anyone gets a second one, when only two can race', () => {
    for (const n of [3, 5, 15]) {
      const rounds: Heat[][] = [];
      for (let r = 0; r < 2 * n; r++) {
        const heats = drawHeats(range(n), 2, rounds);
        expect(heats.flatMap((h) => h.cars).sort((a, b) => a! - b!)).toEqual(range(n));
        expect(heats.map((h) => h.cars.length)).toEqual([...Array.from({ length: (n - 1) / 2 }, () => 2), 1]);
        rounds.push(heats);
      }
      const passes = rounds.map((heats) => heats.at(-1)!);
      expect(passes.slice(0, n).map((h) => h.cars[0]!).sort((a, b) => a - b)).toEqual(range(n));
      expect(championshipTable(n, [passes])).toEqual(range(n).map((player) => ({ player, points: 10, wins: 0, place: 1 })));
    }
    // Somebody has left, and what older versions saved for a player without a race counts as well.
    expect(drawHeats([0, 2, 3], 2, [[heat([1, 3]), heat([0])], [heat([1, 0]), heat([2], [1])]]).at(-1)).toEqual({ cars: [3], places: [1] });
    expect(drawHeats([0, 2], 2, []).map((h) => h.cars.length)).toEqual([2]);
  });
  it('let players meet new opponents, and the leader start last', () => {
    const first = [heat([0, 1], [1, 2]), heat([2, 3], [1, 2])];
    for (let n = 0; n < 20; n++) {
      for (const { cars } of drawHeats(range(4), 2, [first])) expect([[1, 2], [3, 2], [1, 3], [3, 1], [0, 2], [2, 0], [3, 0], [1, 2]]).toContainEqual(cars);
    }
    expect(drawHeats(range(4), 4, [[heat([0, 1, 2, 3], [4, 1, 3, 2])]])[0]!.cars).toEqual([0, 2, 3, 1]);
  });
  it('never leave a duel of the first round empty, and end every bracket with one winner', () => {
    for (let n = 2; n <= 16; n++) {
      let round = drawBracket(range(n));
      expect(round.flatMap((h) => h.cars).filter((c) => c !== null).sort((a, b) => a! - b!)).toEqual(range(n));
      expect(round.every((h) => h.cars.some((c) => c !== null))).toBe(true);
      const rounds = [round];
      const play = (r: Heat[]) => r.map((h) => (h.cars.includes(null) ? h : { ...h, places: [2, 1] }));
      while (round.length > 1) {
        rounds[rounds.length - 1] = play(round);
        round = nextDuels(rounds.at(-1)!, () => true);
        rounds.push(round);
      }
      rounds[rounds.length - 1] = play(round);
      const table = knockoutTable(n, rounds);
      expect(table.filter((r) => r.place === 1).map((r) => r.player)).toEqual([duelWinner(rounds.at(-1)![0]!)]);
      expect(table[1]!.place).toBe(2);
    }
  });
  it('send the car that started second on after a draw, and nobody when nobody came', () => {
    expect(duelWinner(heat([4, 7], [1, 1]))).toBe(7);
    expect(duelWinner(heat([4, 7], [null, null]))).toBeNull();
    expect(duelWinner(heat([null, 7]))).toBe(7);
  });
});

const database = new TestDatabase();
afterAll(() => database.close());

describe('the server side', () => {
  let store: Store;
  let races: Races;
  let tournaments: Tournaments;
  beforeEach(async () => {
    await database.clear();
    store = await Store.open(database);
    const tracks = await Tracks.open(store);
    races = new Races(store, tracks);
    tournaments = new Tournaments(store, races, tracks);
  });
  const options = { name: '', format: 'championship', trackIds: ['first-loop', 'big-oval'], laps: 1, time: 'rapid', zones: ['oil', 'gravel', 'turbo'], rated: true, player: 'ana' } as const;
  const everyone = () => true;
  async function setUp(owners: string[], more: object = {}): Promise<string> {
    const { code } = await tournaments.create(owners[0]!, { ...options, ...more });
    for (const owner of owners.slice(1)) await tournaments.join(owner, code, [owner]);
    return code;
  }
  const begin = async (code: string, owner = 'ana'): Promise<string[]> => {
    const { races: opened } = await tournaments.startRound(owner, code, everyone);
    for (const race of opened) await races.forTournaments.begin(race.code, everyone);
    return opened.map((r) => r.code);
  };
  const giveUp = async (code: string, owner: string): Promise<TournamentRecord> => (await tournaments.record(await races.forTournaments.retire(code, owner)))!;
  const driver = async (code: string, seat: number): Promise<string> => (await races.get(code)).seats[seat]!.owner!;

  it('refuses bad settings', async () => {
    for (const bad of [{ trackIds: [] }, { trackIds: ['nope'] }, { laps: 0 }, { time: 'none' }, { player: ' ' }, { name: 'x'.repeat(31) }]) {
      await expect(tournaments.create('ana', { ...options, ...bad } as typeof options)).rejects.toThrow();
    }
    const code = await setUp(['ana']);
    await expect(tournaments.startRound('ana', code, everyone)).rejects.toThrow('at least 2');
    await expect(tournaments.join('ana', code, ['ana'])).rejects.toThrow('already');
    await expect(tournaments.join('ben', code, ['ben', 'cy'])).rejects.toThrow('own device');
    await expect(tournaments.addAi('ben', code, 'easy')).rejects.toThrow('host');
    for (let i = 1; i < 16; i++) await tournaments.addAi('ana', code, 'easy');
    await expect(tournaments.join('ben', code, ['ben'])).rejects.toThrow('full');
  });
  it('plays a championship round by round and keeps the points of players who leave', async () => {
    const code = await setUp(['ana', 'ben', 'cy']);
    const [first] = await begin(code);
    await expect(tournaments.startRound('ana', code, everyone)).rejects.toThrow('still going on');
    expect(await giveUp(first!, 'ben')).toMatchObject({ status: 'racing' });
    expect(await giveUp(first!, 'cy')).toMatchObject({ status: 'break' });
    const { races: none } = (await tournaments.leave('cy', code))!;
    expect(none).toEqual([]);
    const [second] = await begin(code);
    expect((await races.get(second!)).seats.map((s) => s.name)).toEqual(expect.arrayContaining(['ana', 'ben']));
    const end = await giveUp(second!, 'ana');
    expect(end.status).toBe('over');
    expect(championshipTable(3, end.rounds).map((r) => r.points)).toEqual([5, 5, 0]);
  });
  it('leaves nobody without points on a track for two', async () => {
    await store.tracks.save({ track: { ...firstLoop, id: 'narrow', starts: firstLoop.starts.slice(0, 2) }, owner: null }, 99);
    const code = await setUp(['ana', 'ben', 'cy'], { trackIds: ['narrow', 'narrow'] });
    const opened = await begin(code);
    expect(opened).toHaveLength(1);
    const { rounds } = (await tournaments.find(code))!;
    expect(rounds[0]!.at(-1)).toMatchObject({ code: null, places: [1] });
    expect(await giveUp(opened[0]!, await driver(opened[0]!, 0))).toMatchObject({ status: 'break' });
    const [next] = await begin(code);
    const end = await giveUp(next!, await driver(next!, 0));
    expect(end.status).toBe('over');
    expect(new Set(end.rounds.map((round) => round.at(-1)!.cars[0])).size).toBe(2);
    expect(championshipTable(3, end.rounds).filter((row) => row.points >= 5).length).toBeGreaterThanOrEqual(2);
  });
  it('races with the chosen zones only, in every round', async () => {
    const code = await setUp(['ana', 'ben'], { zones: ['turbo'] });
    expect(tournaments.view((await tournaments.find(code))!, 'ana', everyone, null).zones).toEqual(['turbo']);
    for (let round = 0; round < 2; round++) {
      const [race] = await begin(code);
      expect(zoneKindsOf([(await races.get(race!)).track])).toEqual(['turbo']);
      await giveUp(race!, 'ben');
    }
    const plain = await setUp(['ana', 'ben'], { zones: [] });
    const [race] = await begin(plain);
    expect((await races.get(race!)).track.zones).toBeUndefined();
  });
  it('lets the AI get ready for every round before it starts', async () => {
    const code = await setUp(['ana', 'ben']);
    expect(tournaments.aiAhead((await tournaments.find(code))!)).toEqual([]);
    for (const level of ['hard', 'easy', 'hard'] as const) await tournaments.addAi('ana', code, level);
    for (const track of ['first-loop', 'big-oval']) {
      const ahead = tournaments.aiAhead((await tournaments.find(code))!);
      expect(ahead.map((a) => [a.level, a.config.track.id])).toEqual([['hard', track], ['easy', track]]);
      const { races: opened } = await tournaments.startRound('ana', code, everyone);
      for (const race of opened) expect(race).toMatchObject({ track: ahead[0]!.config.track, laps: ahead[0]!.config.laps });
      const t = (await tournaments.find(code))!;
      await store.tournaments.save({ ...t, status: 'break', rounds: t.rounds.map((round) => round.map((h) => ({ ...h, places: h.cars.map((_, i) => i + 1) }))) });
    }
    expect(tournaments.aiAhead((await tournaments.find(code))!)).toEqual([]);
  });
  it('plays a knockout with a free pass, and a winner who quits lets the other one through', async () => {
    const code = await setUp(['ana', 'ben', 'cy'], { format: 'knockout' });
    const opened = await begin(code);
    expect(opened).toHaveLength(1);
    const winner = await driver(opened[0]!, 1);
    expect(await giveUp(opened[0]!, await driver(opened[0]!, 0))).toMatchObject({ status: 'break' });
    const { tournament } = (await tournaments.leave(winner, code))!;
    expect(tournament.status).toBe('over');
    const free = tournament.rounds[0]!.find((h) => h.code === null)!.cars.find((c) => c !== null);
    expect(duelWinner(tournament.rounds.at(-1)![0]!)).toBe(free);
  });
  it('lets others start the next round only while the host is away', async () => {
    const code = await setUp(['ana', 'ben', 'cy']);
    const [first] = await begin(code);
    await giveUp(first!, 'ben');
    await giveUp(first!, 'cy');
    await expect(tournaments.startRound('ben', code, everyone)).rejects.toThrow('host');
    await expect(tournaments.startRound('eve', code, () => false)).rejects.toThrow('host');
    await tournaments.startRound('ben', code, (o) => o !== 'ana');
  });
  it('starts a race without the missing, and lets a car without a driver roll on', async () => {
    const code = await setUp(['ana', 'ben', 'cy']);
    const { races: opened } = await tournaments.startRound('ana', code, everyone);
    const race = opened[0]!.code;
    await expect(races.move('ana', race, 0, { x: 0, y: 0 })).rejects.toThrow('not started');
    let now = await races.forTournaments.begin(race, (o) => o !== 'ben');
    expect(now.seats.find((s) => s.owner === 'ben')!.out).toBe(true);
    for (let n = 0; n < 4; n++) {
      const [mover] = (await Promise.all(['ana', 'cy'].map((o) => races.move(o, race, now.moves.length, { x: 0, y: 0 }).catch(() => null)))).filter((r) => r !== null);
      now = mover!;
    }
    expect(now.moves.length).toBeGreaterThanOrEqual(5);
  });
  it('gives nobody the win when nobody came', async () => {
    const code = await setUp(['ana', 'ben', 'cy', 'dan'], { format: 'knockout' });
    const { races: opened } = await tournaments.startRound('ana', code, everyone);
    const empty = opened.find((r) => !r.seats.some((s) => s.owner === 'ana'))!;
    const here = opened.find((r) => r !== empty)!;
    await tournaments.record(await races.forTournaments.begin(empty.code, () => false));
    expect(await tournaments.record(await races.forTournaments.begin(here.code, (o) => o === 'ana'))).toMatchObject({ status: 'break' });
    const { tournament } = await tournaments.startRound('ana', code, everyone);
    expect(tournament.status).toBe('over');
    expect(tournament.entrants[duelWinner(tournament.rounds.at(-1)![0]!)!]!.name).toBe('ana');
  });
  it('does not let the host decide a rated race', async () => {
    const accounts = new Accounts(store);
    const [ana, ben] = [ownerKey((await accounts.register('a'.repeat(32), 'Ana', '483920')).id), ownerKey((await accounts.register('b'.repeat(32), 'Ben', '483920')).id)];
    const values = async () => (await store.ratings.of([1, 2])).map((r) => r.rapid.value);
    const { code } = await tournaments.create(ana, { ...options, trackIds: ['first-loop'], player: 'x' });
    await tournaments.join(ben, code, ['x']);
    const [race] = await begin(code, ana);
    await races.move(await driver(race!, 0), race!, 0, { x: 0, y: 0 });
    await expect(tournaments.remove(ana, code, 1)).rejects.toThrow('Ben is in a rated race');
    expect((await races.get(race!)).status).toBe('racing');
    expect(await values()).toEqual([1200, 1200]);
    // Leaving of one's own will still loses it.
    const { races: [over] } = (await tournaments.leave(ben, code))!;
    expect(over).toMatchObject({ status: 'over', rated: true });
    expect(await values()).toEqual([1220, 1180]);
  });
  it('lets the host remove somebody before the first move, or from a race that is not rated', async () => {
    const waiting = await setUp(['ana', 'ben', 'cy']);
    await tournaments.startRound('ana', waiting, everyone);
    expect((await tournaments.remove('ana', waiting, 1))!.races[0]).toMatchObject({ rated: false });
    const code = await setUp(['ana', 'ben', 'cy']);
    const [race] = await begin(code);
    await races.move(await driver(race!, 0), race!, 0, { x: 0, y: 0 });
    expect((await tournaments.remove('ana', code, 1))!.tournament.entrants[1]!.left).toBe(true);
  });
  it('rates races between accounts, but not for players who never came', async () => {
    const accounts = new Accounts(store);
    const ana = ownerKey((await accounts.register('a'.repeat(32), 'Ana', '483920')).id);
    const code = (await tournaments.create(guestKey('b'.repeat(32)), { ...options, player: 'guest' })).code;
    await tournaments.join(ana, code, ['ignored']);
    // The guest signs up in the lobby and keeps the place.
    const ben = ownerKey((await accounts.register('b'.repeat(32), 'Ben', '483920')).id);
    expect((await tournaments.find(code))!.entrants.map((e) => e.owner)).toEqual([ben, ana]);
    const values = async () => (await store.ratings.of([1, 2])).map((r) => r.rapid.races);

    const { races: first } = await tournaments.startRound(ben, code, everyone);
    await tournaments.record(await races.forTournaments.begin(first[0]!.code, (o) => o === ana));
    expect(await values()).toEqual([0, 0]);
    const [second] = await begin(code, ben);
    const up = (await races.get(second!)).seats[0]!.owner!;
    await races.move(up, second!, 0, { x: 0, y: 0 });
    const over = await races.forTournaments.retire(second!, up);
    expect(over).toMatchObject({ status: 'over', rated: true });
    expect(over.results!.map((r) => Math.sign(r.change))).toEqual([-1, 1]);
    expect(await values()).toEqual([1, 1]);
  });
  it('shows an invite until it is answered', async () => {
    const accounts = new Accounts(store);
    const { id } = await accounts.register('a'.repeat(32), 'Ana', '483920');
    const code = await setUp(['ben']);
    await tournaments.invite('ben', code, 'Ben', id);
    expect(await tournaments.invitesFor(id)).toMatchObject([{ code, from: 'Ben', tournament: "ana's cup" }]);
    await tournaments.declineInvite(id, code);
    expect(await tournaments.invitesFor(id)).toEqual([]);
  });
});

class Device {
  readonly seen: ServerMessage[] = [];
  #wake: (() => void)[] = [];
  readonly socket: WebSocket;
  constructor(port: number) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.socket.on('message', (data) => {
      this.seen.push(JSON.parse(String(data)));
      this.#wake.splice(0).forEach((wake) => wake());
    });
  }
  static async connect(port: number, id: number): Promise<Device> {
    const device = new Device(port);
    await new Promise((done) => device.socket.once('open', done));
    device.send({ type: 'hello', token: String(id).repeat(32) });
    return device;
  }
  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }
  async any(): Promise<ServerMessage> {
    while (this.seen.length === 0) await new Promise<void>((done) => this.#wake.push(done));
    return this.seen.shift()!;
  }
  async next<T extends ServerMessage['type']>(type: T, when: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true): Promise<Extract<ServerMessage, { type: T }>> {
    for (;;) {
      while (this.seen.length > 0) {
        const message = this.seen.shift() as Extract<ServerMessage, { type: T }>;
        if (message.type === type && when(message)) return message;
      }
      await new Promise<void>((done) => this.#wake.push(done));
    }
  }
}

describe('devices in a tournament', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  const start = async () => {
    app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
  };
  beforeEach(async () => {
    await database.clear();
    await signUp(database, 'Ana', 'Ben');
    await start();
  });
  afterEach(() => app.close());
  const create = { type: 'createTournament', name: 'Cup', format: 'championship', trackIds: ['first-loop'], laps: 1, time: 'rapid', zones: ['oil', 'gravel', 'turbo'], rated: false, player: 'Ana' } as const;

  it('go to their race by themselves, and see the result in the table', async () => {
    const [ana, ben] = [await Device.connect(app.port, 1), await Device.connect(app.port, 2)];
    ana.send(create);
    const { code } = (await ana.next('tournament')).tournament;
    ben.send({ type: 'join', code, names: ['Ben'] });
    await ana.next('tournament', (m) => m.tournament.entrants.length === 2);
    ben.send({ type: 'start' });
    expect((await ben.next('error')).message).toContain('host');
    ana.send({ type: 'start' });
    const devices = [ana, ben];
    const isOn = (m: { race: { waiting: number | null } }) => m.race.waiting === null;
    let race = (await ana.next('race', isOn)).race;
    await ben.next('race', isOn);
    const front = race.seats[0]!.yours ? 0 : 1;
    const { moves } = solve(firstLoop, firstLoop.starts[0]!, 1);
    for (const accel of moves) {
      devices[front]!.send({ type: 'move', turn: race.moves.length, accel });
      race = (await ana.next('race', (m) => m.race.moves.length > race.moves.length)).race;
      if (race.status === 'over') break;
      devices[1 - front]!.send({ type: 'move', turn: race.moves.length, accel: { x: 0, y: 0 } });
      race = (await ana.next('race', (m) => m.race.moves.length > race.moves.length)).race;
    }
    expect(race).toMatchObject({ status: 'over', youHost: false, tournament: { code, name: 'Cup', round: 1 } });
    ana.send({ type: 'rematch' });
    await ana.next('error');
    ben.send({ type: 'open', code });
    const { tournament } = await ben.next('tournament');
    expect(tournament).toMatchObject({ status: 'over', rounds: [[{ places: [1, 2] }]] });
    expect(JSON.stringify(tournament)).not.toContain('owner');
  });
  it('wait for a missing player, also after a restart, and end the race when only one is left', async () => {
    const [ana, ben] = [await Device.connect(app.port, 1), await Device.connect(app.port, 2)];
    ana.send(create);
    const { code } = (await ana.next('tournament')).tournament;
    ben.send({ type: 'join', code, names: ['Ben'] });
    await ana.next('tournament', (m) => m.tournament.entrants.length === 2);
    ben.socket.close();
    await ana.next('tournament', (m) => !m.tournament.entrants[1]!.connected);
    ana.send({ type: 'start' });
    const { race } = await ana.next('race');
    expect(race.waiting).toBeGreaterThan(170_000);
    expect(race.clock!.running).toBe(false);
    await app.close();
    await start();
    const back = await Device.connect(app.port, 1);
    back.send({ type: 'open', code: race.code });
    expect((await back.next('race')).race.waiting).toBeGreaterThan(170_000);
    back.send({ type: 'open', code });
    expect((await back.next('tournament')).tournament.waiting).toBeGreaterThan(170_000);
    back.send({ type: 'removeEntrant', entrant: 1 });
    expect((await back.next('tournament', (m) => m.tournament.status === 'over')).tournament.rounds[0]![0]!.places).toContain(1);
  });
  it('watch AI cars play a whole knockout', async () => {
    const ana = await Device.connect(app.port, 1);
    ana.send({ ...create, format: 'knockout' });
    const { code } = (await ana.next('tournament')).tournament;
    for (let i = 0; i < 4; i++) ana.send({ type: 'addAi', level: i % 2 ? 'hard' : 'medium' });
    await ana.next('tournament', (m) => m.tournament.entrants.length === 5);
    ana.send({ type: 'start' });
    const play = async (): Promise<TournamentView> => {
      for (;;) {
        // Ana never moves, so she loses her duel and watches the rest.
        const message = await ana.any();
        if (message.type === 'tournament') {
          if (message.tournament.status === 'over') return message.tournament;
          if (message.tournament.status === 'break') ana.send({ type: 'start' });
        } else if (message.type === 'race') {
          const { race } = message;
          if (race.status === 'over') ana.send({ type: 'open', code });
          else if (race.waiting === null && race.clock!.running) ana.send({ type: 'move', turn: race.moves.length, accel: { x: 0, y: 0 } });
        }
      }
    };
    const { rounds } = await play();
    expect(rounds.map((r) => r.length)).toEqual([4, 2, 1]);
    expect(rounds.at(-1)![0]!.places).toContain(1);
  }, 60_000);
  it('need an account to host one, but not to join', async () => {
    const [ana, eve] = [await Device.connect(app.port, 1), await Device.connect(app.port, 3)];
    eve.send({ ...create, player: 'Eve' });
    expect((await eve.next('error')).message).toContain('account');
    ana.send(create);
    eve.send({ type: 'join', code: (await ana.next('tournament')).tournament.code, names: ['Eve'] });
    await ana.next('tournament', (m) => m.tournament.entrants.length === 2);
  });
  it('see the tournament disappear when the host leaves an empty lobby', async () => {
    const ana = await Device.connect(app.port, 1);
    ana.send(create);
    const { code } = (await ana.next('tournament')).tournament;
    ana.send({ type: 'leave' });
    await ana.next('closed');
    ana.send({ type: 'open', code });
    expect((await ana.next('error')).message).toContain('no race');
  });
  it('can watch without disturbing the players or running their clocks', async () => {
    const [ana, eve] = [await Device.connect(app.port, 1), await Device.connect(app.port, 2)];
    ana.send(create);
    const { code } = (await ana.next('tournament')).tournament;
    ana.send({ type: 'addAi', level: 'easy' });
    ana.send({ type: 'start' });
    // Until it is her turn, since the AI car may start first.
    const { race } = await ana.next('race', (m) => m.race.clock!.running);
    ana.seen.length = 0;
    eve.send({ type: 'open', code });
    await eve.next('tournament');
    eve.send({ type: 'open', code: race.code });
    expect((await eve.next('race')).race).toMatchObject({ watchers: 1, clock: { running: true } });
    expect(await ana.any()).toEqual({ type: 'watchers', code: race.code, watchers: 1 });
    ana.socket.close();
    expect((await eve.next('race', (m) => !m.race.clock!.running)).race.watchers).toBe(1);
  });
  it('cannot send nonsense', () => {
    expect(parseMessage(JSON.stringify(create))).toEqual(create);
    for (const bad of [{ format: 'league' }, { trackIds: 'x' }, { trackIds: Array(11).fill('x') }, { rated: 1 }, { zones: undefined }, { zones: ['lava'] }, { player: 3 }]) expect(parseMessage(JSON.stringify({ ...create, ...bad }))).toBeNull();
  });
});
