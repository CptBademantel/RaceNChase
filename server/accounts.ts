import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { MAX_NAME_LENGTH, PIN_LENGTH } from '../shared/protocol.ts';
import { UserError } from './errors.ts';
import type { AccountRecord, Store } from './store.ts';

const MINUTE = 60_000;
/** Wrong PINs in a row before an account has to wait. Every further one doubles the wait. */
const FREE_TRIES = 5;
const LONGEST_WAIT = 60 * MINUTE;
const MAX_ACCOUNTS = 2000;
/** Friends and open requests one account can have. */
const MAX_FRIENDS = 100;

const PINS_TO_AVOID = ['123123', '121212', '112233', '123321', '696969', '159753', '147258'];

/** Seats and tracks of an account belong to this owner. It can never equal the token of a device, which is hexadecimal. */
export const ownerKey = (account: number): string => `account:${account}`;

export function accountOf(owner: string | null): number | null {
  const id = /^account:(\d+)$/.exec(owner ?? '')?.[1];
  return id === undefined ? null : Number(id);
}

/** Names that differ only in upper and lower case are the same. */
const nameKey = (name: string): string => cleanName(name).toLowerCase();
const cleanName = (name: string): string => name.normalize('NFKC').trim().replace(/\s+/g, ' ');

/** The database knows devices only by this, so a copy of it does not let anyone in. */
const deviceKey = (token: string): string => createHash('sha256').update(token).digest('hex');

const slowHash = promisify<string, Buffer, number, Buffer>(scrypt);

async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await slowHash(pin, salt, 32)).toString('hex')}`;
}

async function matches(pin: string, saved: string): Promise<boolean> {
  const [salt, hash] = saved.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await slowHash(pin, salt!, 32), hash!);
}

function isEasyPin(pin: string): boolean {
  const steps = new Set([...pin].slice(1).map((digit, i) => Number(digit) - Number(pin[i])));
  const oneStep = steps.size === 1 && [-1, 0, 1].some((s) => steps.has(s));
  return oneStep || PINS_TO_AVOID.includes(pin);
}

function requireGoodPin(pin: string): void {
  if (pin.length !== PIN_LENGTH || !/^\d+$/.test(pin)) throw new UserError(`A PIN has ${PIN_LENGTH} digits.`);
  if (isEasyPin(pin)) throw new UserError('That PIN is too easy to guess. Pick another one.');
}

/** Lets something happen only so often within a stretch of time, counted for the whole server. */
class Limit {
  readonly #most: number;
  readonly #span: number;
  #times: number[] = [];

  constructor(most: number, span: number) {
    this.#most = most;
    this.#span = span;
  }

  take(): void {
    const now = Date.now();
    this.#times = this.#times.filter((t) => now - t < this.#span);
    if (this.#times.length >= this.#most) throw new UserError('Too many people are trying that right now. Wait a moment and try again.');
    this.#times.push(now);
  }
}

/** Names, PINs and friendships. Like races, only one call may run at a time, which also counts wrong PINs correctly. */
export class Accounts {
  readonly #store: Store;
  /** Checking a PIN is slow on purpose, so this also keeps a flood of guesses from holding up the races. */
  readonly #pinChecks = new Limit(30, MINUTE);
  readonly #signUps = new Limit(20, 10 * MINUTE);

  constructor(store: Store) {
    this.#store = store;
  }

  /** The account a device is logged in to. */
  async of(device: string): Promise<AccountRecord | null> {
    return this.#store.accountOfDevice(deviceKey(device));
  }

  /** Creates an account and logs the device in. */
  async register(device: string, rawName: string, pin: string): Promise<AccountRecord> {
    const name = cleanName(rawName);
    if (name.length < 2 || name.length > MAX_NAME_LENGTH) throw new UserError(`A name has 2 to ${MAX_NAME_LENGTH} characters.`);
    if (!/^[\p{L}\p{M}\p{N} _.-]+$/u.test(name)) throw new UserError('Names can have letters, digits, spaces, dots, - and _.');
    requireGoodPin(pin);
    if (await this.#store.accountByName(nameKey(name))) throw new UserError('That name is taken.');
    if (await this.#store.countAccounts() >= MAX_ACCOUNTS) throw new UserError('This server has no room for more accounts.');
    this.#signUps.take();
    const hash = await hashPin(pin);
    // What was done on this device as a guest now belongs to the new account.
    return this.#store.together(async (inside) => {
      const account = await inside.addAccount(name, nameKey(name), hash);
      await inside.logIn(deviceKey(device), account.id);
      await inside.moveSeats(device, ownerKey(account.id));
      await inside.moveTournaments(device, ownerKey(account.id));
      await inside.moveTracks(device, ownerKey(account.id));
      await inside.moveRuns(device, ownerKey(account.id), account.name);
      return account;
    });
  }

  /** `code` is the race on the screen and `tournament` the tournament there, if any. Logging in must not cost anyone the car they are driving there. */
  async logIn(device: string, name: string, pin: string, code: string | null, tournament: string | null = null): Promise<AccountRecord> {
    const account = await this.#byName(name);
    await this.#checkPin(account, pin);
    if (tournament !== null) await this.#store.moveTournaments(device, ownerKey(account.id), tournament);
    else if (code !== null) await this.#store.moveSeats(device, ownerKey(account.id), code);
    await this.#store.logIn(deviceKey(device), account.id);
    return account;
  }

  async logOut(device: string): Promise<void> {
    await this.#store.logOut(deviceKey(device));
  }

  /** Also logs out every other device, in case somebody else knew the old PIN. */
  async changePin(device: string, id: number, old: string, pin: string): Promise<void> {
    requireGoodPin(pin);
    await this.#checkPin((await this.#store.account(id))!, old);
    const hash = await hashPin(pin);
    await this.#store.together(async (inside) => {
      await inside.setPin(id, hash);
      await inside.logOutAccount(id);
      await inside.logIn(deviceKey(device), id);
    });
  }

  /** For the person who runs the server, when somebody forgot their PIN. Returns the new one. */
  async resetPin(name: string): Promise<string> {
    const account = await this.#byName(name);
    let pin: string;
    do pin = String(randomInt(10 ** PIN_LENGTH)).padStart(PIN_LENGTH, '0');
    while (isEasyPin(pin));
    await this.#store.setPin(account.id, await hashPin(pin));
    await this.#store.logOutAccount(account.id);
    return pin;
  }

  /** Asks somebody to be friends, or says yes when they asked first. */
  async addFriend(id: number, name: string): Promise<void> {
    const other = await this.#byName(name);
    if (other.id === id) throw new UserError('That is you.');
    const { friends, asked } = await this.friends(id);
    if (friends.some((f) => f.id === other.id)) throw new UserError(`${other.name} is already your friend.`);
    if (friends.length + asked.length >= MAX_FRIENDS) throw new UserError(`You can have at most ${MAX_FRIENDS} friends and open requests.`);
    await this.#store.addFriend(id, other.id);
  }

  /** Ends a friendship, turns down a request or takes one back. */
  async removeFriend(id: number, name: string): Promise<void> {
    await this.#store.removeFriend(id, (await this.#byName(name)).id);
  }

  /** Friends, people this account asked, and people who ask this account. */
  async friends(id: number): Promise<{ friends: AccountRecord[]; asked: AccountRecord[]; asking: AccountRecord[] }> {
    const mine = await this.#store.friendsAddedBy(id);
    const theirs = await this.#store.friendsWhoAdded(id);
    const both = (a: AccountRecord): boolean => mine.some((m) => m.id === a.id) && theirs.some((t) => t.id === a.id);
    return { friends: mine.filter(both), asked: mine.filter((a) => !both(a)), asking: theirs.filter((a) => !both(a)) };
  }

  async #byName(name: string): Promise<AccountRecord> {
    const account = await this.#store.accountByName(nameKey(name));
    if (!account) throw new UserError('There is no account with that name.');
    return account;
  }

  /** The count of wrong PINs is kept on disk, so restarting the server does not give an attacker new tries. */
  async #checkPin(account: AccountRecord, pin: string): Promise<void> {
    const wait = account.lockedUntil - Date.now();
    if (wait > 0) {
      const minutes = Math.ceil(wait / MINUTE);
      throw new UserError(`Too many wrong PINs. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
    }
    this.#pinChecks.take();
    if (await matches(pin, account.pin)) {
      if (account.failures > 0) await this.#store.setFailures(account.id, 0, 0);
      return;
    }
    const failures = account.failures + 1;
    const pause = failures < FREE_TRIES ? 0 : Math.min(MINUTE * 2 ** (failures - FREE_TRIES), LONGEST_WAIT);
    await this.#store.setFailures(account.id, failures, pause && Date.now() + pause);
    throw new UserError('That PIN is wrong.');
  }
}
