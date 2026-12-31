import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { MAX_NAME_LENGTH, MAX_NOTE_LENGTH, PIN_LENGTH } from '../shared/protocol.ts';
import { AddressLimit } from './address-limit.ts';
import { UserError } from './errors.ts';
import { guestKey, type Guests } from './guests.ts';
import { DELETED, type AccountRecord, type Failures, type InviteRecord, type Store } from './store.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Wrong PINs in a row before an account has to wait. Every further one doubles the wait. */
const FREE_TRIES = 5;
/** With this, somebody who never gives up gets about 400 of the million PINs in a year. */
const LONGEST_WAIT = DAY;
/** Wrong PINs, names and links that one address may send in an hour, over all accounts. */
const TRIES_PER_ADDRESS = 20;
/** How many names without an account and how many addresses are remembered at once. */
const MAX_REMEMBERED = 10_000;
const MAX_ACCOUNTS = 20_000;
/** New accounts from one address in an hour. A whole family or a table of friends can still sign up together. */
const SIGN_UPS_PER_ADDRESS = 8;
/** Friends and open requests one account can have. */
const MAX_FRIENDS = 100;

/** An invite has to reach somebody first. A link for a new PIN is wanted right away. */
const INVITE_LASTS = 7 * DAY;
const PIN_LINK_LASTS = DAY;
const MAX_INVITES = 100;

const PINS_TO_AVOID = ['112233', '123321', '159753', '147258'];


/** Seats and tracks of an account belong to this owner. It can never equal the key of a guest. */
export const ownerKey = (account: number): string => `account:${account}`;

export function accountOf(owner: string | null): number | null {
  const id = /^account:(\d+)$/.exec(owner ?? '')?.[1];
  return id === undefined ? null : Number(id);
}

/** Names that differ only in upper and lower case are the same. */
const nameKey = (name: string): string => cleanName(name).toLowerCase();
const cleanName = (name: string): string => name.normalize('NFKC').trim().replace(/\s+/g, ' ');

/** The database knows devices, sessions and links only by this, so a copy of it does not let anyone in. */
const secretKey = (token: string): string => createHash('sha256').update(token).digest('hex');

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
  const repeats = /^(\d\d)\1\1$|^(\d{3})\2$/.test(pin);
  return oneStep || repeats || PINS_TO_AVOID.includes(pin);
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

const WRONG_LOGIN = 'That name or PIN is wrong.';
const DEAD_LINK = 'This link does not work any more. Ask for a new one.';
const BLOCKED = 'This account is blocked. Ask the person who runs this server.';
const NO_ADMIN_LINKS = 'Admins get a new PIN only from the person who runs this server.';
const CHANGED = 'This account has just been changed. Try again.';

/** Checked for names without an account, so the answer takes as long as for the others. */
const NOBODY = hashPin(randomBytes(16).toString('hex'));

function waitText(wait: number): string {
  const minutes = Math.ceil(wait / MINUTE);
  if (minutes > 90) return `${Math.ceil(minutes / 60)} hours`;
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** Remembers one more wrong PIN and how long to wait after it. */
function oneMore({ failures: before }: Failures): Failures {
  const failures = before + 1;
  const pause = failures < FREE_TRIES ? 0 : Math.min(MINUTE * 2 ** (failures - FREE_TRIES), LONGEST_WAIT);
  return { failures, lockedUntil: pause && Date.now() + pause };
}

const NONE: Failures = { failures: 0, lockedUntil: 0 };

/** Adds to a map that strangers can fill, and drops the oldest entry when it is full. */
function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value!);
}

export interface AccountOptions {
  /** Whether a new account needs an invite. */
  readonly inviteOnly?: boolean;
  /** Who owns what guests did. Without it, only databases without data from older versions work. */
  readonly guests?: Guests;
}

/** The secret of a new login. Every login gets one of its own, so nothing that was known before can be used for it. */
export const newSession = (): string => randomBytes(16).toString('hex');

/**
 * Names, PINs and friendships. `device` is the secret that a browser makes for itself, and says who a guest is.
 * `session` is the secret from `newSession` that a login hangs on. Like races, only one call may run at a time, which also counts
 * wrong PINs correctly.
 */
export class Accounts {
  readonly #store: Store;
  /** Checking a PIN is slow on purpose, so this also keeps a flood of guesses from holding up the races. */
  readonly #pinChecks = new Limit(30, MINUTE);
  readonly #signUps = new Limit(60, 10 * MINUTE);
  readonly #signUpsFrom = new AddressLimit(SIGN_UPS_PER_ADDRESS, HOUR, 'There have been many new accounts from your network. Try again in an hour.');
  readonly inviteOnly: boolean;
  readonly #guestOwner: (device: string) => string;
  /** Wrong PINs for names without an account, which are treated the same so nobody learns which names exist. */
  readonly #unknownNames = new Map<string, Failures>();
  /** When each address sent something wrong. */
  readonly #wrongFrom = new Map<string, readonly number[]>();

  constructor(store: Store, { inviteOnly = false, guests }: AccountOptions = {}) {
    this.#guestOwner = (device) => guests?.ownerOf(device) ?? guestKey(device);
    this.#store = store;
    this.inviteOnly = inviteOnly;
  }

  /** The account that a session is logged in to. */
  async of(session: string): Promise<AccountRecord | null> {
    return this.#store.accounts.ofDevice(secretKey(session));
  }

  /** The accounts that these sessions are logged in to, by session. Leaves out those without one. */
  async ofAll(sessions: readonly string[]): Promise<Map<string, number>> {
    const found = await this.#store.logins.of(sessions.map(secretKey));
    return new Map(sessions.flatMap((session) => {
      const account = found.get(secretKey(session));
      return account === undefined ? [] : [[session, account]];
    }));
  }

  /** Creates an account and logs the device in. `link` is the secret of an invite. */
  async register(device: string, rawName: string, pin: string, link: string | null = null, address: string | null = null, session = device): Promise<AccountRecord> {
    // Comes first, so that without an invite nobody learns which names are taken.
    const invite = link === null && !this.inviteOnly ? null : await this.#openLink(link, address);
    if (invite && invite.account !== null) throw new UserError('This link is for a new PIN, not for a new account.');
    const name = cleanName(rawName);
    if (name.length < 2 || name.length > MAX_NAME_LENGTH) throw new UserError(`A name has 2 to ${MAX_NAME_LENGTH} characters.`);
    if (!/^[\p{L}\p{M}\p{N} _.-]+$/u.test(name)) throw new UserError('Names can have letters, digits, spaces, dots, - and _.');
    requireGoodPin(pin);
    if (await this.#store.accounts.byName(nameKey(name))) throw new UserError('That name is taken.');
    if (await this.#store.accounts.count() >= MAX_ACCOUNTS) throw new UserError('This server has no room for more accounts.');
    if (!invite) this.#signUpsFrom.check(address);
    this.#signUps.take();
    if (!invite) this.#signUpsFrom.count(address);
    const hash = await hashPin(pin);
    // What was done on this device as a guest now belongs to the new account.
    return this.#store.together(async (inside) => {
      if (invite && !(await inside.invites.take(invite.id, Date.now()))) throw new UserError(DEAD_LINK);
      const account = await inside.accounts.add(name, nameKey(name), hash, invite?.admin);
      await inside.logins.add(secretKey(session), account.id, secretKey(device));
      const guest = this.#guestOwner(device);
      await inside.races.moveSeats(guest, ownerKey(account.id));
      await inside.tournaments.moveEntrants(guest, ownerKey(account.id));
      await inside.tracks.move(guest, ownerKey(account.id));
      await inside.runs.move(guest, ownerKey(account.id), account.name);
      return account;
    });
  }

  /** `code` is the race on the screen and `tournament` the tournament there, if any. Logging in must not cost anyone the car they are driving there. */
  async logIn(device: string, name: string, pin: string, code: string | null, tournament: string | null = null, address: string | null = null, session = device): Promise<AccountRecord> {
    this.#checkAddress(address);
    const account = await this.#store.accounts.byName(nameKey(name));
    await this.#checkPin(account ?? nameKey(name).slice(0, 100), pin, device, address);
    if (!account) throw new UserError(WRONG_LOGIN);
    return this.#store.together(async (inside) => {
      const now = await this.#unchanged(inside, account);
      if (now.blocked) throw new UserError(BLOCKED);
      if (tournament !== null) await inside.tournaments.moveEntrants(this.#guestOwner(device), ownerKey(account.id), tournament);
      else if (code !== null) await inside.races.moveSeats(this.#guestOwner(device), ownerKey(account.id), code);
      await inside.logins.add(secretKey(session), account.id, secretKey(device));
      return now;
    });
  }

  /** The account as it is now, unless it got another PIN since it was read. Checking a PIN takes long enough for that. */
  async #unchanged(inside: Store, before: AccountRecord): Promise<AccountRecord> {
    const now = await inside.accounts.lock(before.id);
    if (now?.pin !== before.pin) throw new UserError(CHANGED);
    return now;
  }

  /** Logs a watch in to the account of somebody who is logged in already and has typed its code. */
  async logInWatch(id: number, device: string, session: string): Promise<void> {
    await this.#store.together(async (inside) => {
      const account = await inside.accounts.lock(id);
      if (!account || account.blocked) throw new UserError(BLOCKED);
      await inside.logins.add(secretKey(session), id, secretKey(device));
    });
  }

  async logOut(session: string): Promise<void> {
    await this.#store.logins.delete(secretKey(session));
  }

  /** Also logs out every other device, in case somebody else knew the old PIN. */
  async changePin(device: string, id: number, old: string, pin: string, session = device): Promise<void> {
    requireGoodPin(pin);
    const account = (await this.#store.accounts.find(id))!;
    await this.#checkPin(account, old, device, null);
    const hash = await hashPin(pin);
    await this.#store.together(async (inside) => {
      await this.#unchanged(inside, account);
      await this.#setPin(inside, id, hash);
      await inside.logins.add(secretKey(session), id, secretKey(device));
    });
  }

  /** Logs the account out everywhere. Links for a new PIN stop working too, since whoever has one could undo this. */
  async #setPin(inside: Store, id: number, hash: string): Promise<void> {
    await inside.accounts.setPin(id, hash);
    await inside.logins.deleteAccount(id);
    await inside.invites.deleteFor(id);
  }

  /** Sets a new PIN with a link from an admin. Works even while wrong PINs keep the account locked. */
  async usePinLink(device: string, link: string, pin: string, address: string | null = null, session = device): Promise<void> {
    const invite = await this.#openLink(link, address);
    if (invite.account === null) throw new UserError('This link is for a new account.');
    const id = invite.account;
    requireGoodPin(pin);
    const hash = await hashPin(pin);
    await this.#store.together(async (inside) => {
      const account = await inside.accounts.lock(id);
      if (!account || !(await inside.invites.take(invite.id, Date.now()))) throw new UserError(DEAD_LINK);
      if (account.blocked) throw new UserError(BLOCKED);
      // The account may have become one of an admin after the link was made.
      if (account.admin) throw new UserError(NO_ADMIN_LINKS);
      await this.#setPin(inside, id, hash);
      await inside.logins.add(secretKey(session), id, secretKey(device));
    });
  }

  /** The invite behind a link, which stays usable until something has come of it. */
  async #openLink(link: string | null, address: string | null): Promise<InviteRecord> {
    if (link === null) throw new UserError('You need an invite link to create an account here.');
    this.#checkAddress(address);
    const invite = await this.#store.invites.find(secretKey(link), Date.now());
    if (invite) return invite;
    this.#countWrong(address);
    throw new UserError(DEAD_LINK);
  }

  /** Makes a link for one new account. Returns its secret, which is not kept and cannot be shown again. */
  async invite(note: string, admin = false): Promise<{ link: string; expiresAt: number }> {
    return this.#makeLink(this.#store, { note: note.trim().replace(/\s+/g, ' ').slice(0, MAX_NOTE_LENGTH), admin, account: null, expiresAt: Date.now() + INVITE_LASTS });
  }

  /** Makes a link that lets somebody choose a new PIN. An older one for the same account stops working. */
  async pinLink(name: string): Promise<{ link: string; expiresAt: number; name: string }> {
    const { id } = await this.#byName(name);
    return this.#store.together(async (inside) => {
      const account = await inside.accounts.lock(id);
      if (!account) throw new UserError(CHANGED);
      if (account.blocked) throw new UserError('Unblock the account first.');
      // Whoever has the link gets the account, and one admin must not get into the account of another.
      if (account.admin) throw new UserError(NO_ADMIN_LINKS);
      await inside.invites.deleteFor(id);
      return { ...(await this.#makeLink(inside, { note: account.name, admin: false, account: account.id, expiresAt: Date.now() + PIN_LINK_LASTS })), name: account.name };
    });
  }

  async #makeLink(inside: Store, invite: Omit<InviteRecord, 'id'>): Promise<{ link: string; expiresAt: number }> {
    await inside.invites.deleteBefore(Date.now());
    if ((await inside.invites.all(Date.now())).length >= MAX_INVITES) throw new UserError(`There can be at most ${MAX_INVITES} open invites. Cancel some first.`);
    const link = randomBytes(16).toString('hex');
    await inside.invites.add(secretKey(link), invite);
    return { link, expiresAt: invite.expiresAt };
  }

  async cancelInvite(id: number): Promise<void> {
    if (!(await this.#store.invites.delete(id))) throw new UserError('That invite was already used or has expired.');
  }

  async setAdmin(name: string, admin: boolean): Promise<void> {
    const account = await this.#byName(name);
    if (!admin) await this.#requireOtherAdmin(account);
    await this.#store.together(async (inside) => {
      if (admin && (await inside.accounts.lock(account.id))?.blocked) throw new UserError('Unblock the account first.');
      await inside.accounts.setAdmin(account.id, admin);
      // Another admin may have made one, and must not get into the account of an admin with it.
      if (admin) await inside.invites.deleteFor(account.id);
    });
  }

  /** Without any admin, only the person who runs the server could let people in. */
  async #requireOtherAdmin(account: AccountRecord): Promise<void> {
    if (account.admin && !(await this.#store.accounts.all()).some((a) => a.admin && a.id !== account.id)) {
      throw new UserError('This is the only admin. Make somebody else an admin first.');
    }
  }

  /** Whether an account may be deleted: asks for its PIN again, since that cannot be undone. */
  async checkDelete(device: string, id: number, pin: string): Promise<void> {
    const account = (await this.#store.accounts.find(id))!;
    await this.#checkPin(account, pin, device, null);
    await this.#requireOtherAdmin(account);
  }

  /** Deletes an account and everything about it. Races, tournaments and tracks that others use stay, without its name. */
  async delete(id: number): Promise<void> {
    const { name } = (await this.#store.accounts.find(id))!;
    const owner = ownerKey(id);
    await this.#store.together(async (inside) => {
      await inside.races.forget(owner, id, name);
      await inside.tournaments.forget(owner, id, name);
      await inside.tracks.move(owner, DELETED);
      await inside.runs.deleteOf(owner);
      await inside.accounts.delete(id);
    });
  }

  /** Blocking also logs the account out everywhere. */
  async block(name: string, blocked: boolean): Promise<void> {
    const account = await this.#byName(name);
    await this.#store.together(async (inside) => {
      if (blocked && (await inside.accounts.lock(account.id))?.admin) throw new UserError('An admin cannot be blocked.');
      await inside.accounts.setBlocked(account.id, blocked);
      if (!blocked) return;
      await inside.logins.deleteAccount(account.id);
      await inside.invites.deleteFor(account.id);
    });
  }

  /** Those with this in their name, for admins. */
  search(name: string, limit: number): Promise<AccountRecord[]> {
    return this.#store.accounts.search(nameKey(name), limit);
  }

  /** Links that still work, and everyone with an account. */
  async overview(): Promise<{ invites: InviteRecord[]; accounts: AccountRecord[] }> {
    return { invites: await this.#store.invites.all(Date.now()), accounts: await this.#store.accounts.all() };
  }

  /** For the person who runs the server, when somebody forgot their PIN. Returns the new one. */
  async resetPin(name: string): Promise<string> {
    const account = await this.#byName(name);
    let pin: string;
    do pin = String(randomInt(10 ** PIN_LENGTH)).padStart(PIN_LENGTH, '0');
    while (isEasyPin(pin));
    const hash = await hashPin(pin);
    await this.#store.together(async (inside) => {
      await inside.accounts.lock(account.id);
      await this.#setPin(inside, account.id, hash);
    });
    return pin;
  }

  /** Asks somebody to be friends, or says yes when they asked first. */
  async addFriend(id: number, name: string): Promise<void> {
    const other = await this.#byName(name);
    if (other.id === id) throw new UserError('That is you.');
    const { friends, asked } = await this.friends(id);
    if (friends.some((f) => f.id === other.id)) throw new UserError(`${other.name} is already your friend.`);
    if (friends.length + asked.length >= MAX_FRIENDS) throw new UserError(`You can have at most ${MAX_FRIENDS} friends and open requests.`);
    await this.#store.friends.add(id, other.id);
  }

  /** Ends a friendship, turns down a request or takes one back. */
  async removeFriend(id: number, name: string): Promise<void> {
    await this.#store.friends.remove(id, (await this.#byName(name)).id);
  }

  /** Friends, people this account asked, and people who ask this account. */
  async friends(id: number): Promise<{ friends: AccountRecord[]; asked: AccountRecord[]; asking: AccountRecord[] }> {
    const mine = await this.#store.friends.addedBy(id);
    const theirs = await this.#store.friends.whoAdded(id);
    const both = (a: AccountRecord): boolean => mine.some((m) => m.id === a.id) && theirs.some((t) => t.id === a.id);
    return { friends: mine.filter(both), asked: mine.filter((a) => !both(a)), asking: theirs.filter((a) => !both(a)) };
  }

  async #byName(name: string): Promise<AccountRecord> {
    const account = await this.#store.accounts.byName(nameKey(name));
    if (!account) throw new UserError('There is no account with that name.');
    return account;
  }

  /**
   * Counts wrong PINs per account. The count is kept on disk, so restarting the server does not give an attacker
   * new tries. A device that was logged in to the account before has a count of its own, so a stranger who keeps
   * guessing cannot lock its owner out. `account` is only a name when there is no account with it.
   */
  async #checkPin(account: AccountRecord | string, pin: string, device: string, address: string | null): Promise<void> {
    const isUnknown = typeof account === 'string';
    const known = isUnknown ? null : await this.#store.logins.knownDevice(secretKey(device), account.id);
    const before = isUnknown ? (this.#unknownNames.get(account) ?? NONE) : (known ?? account);
    const wait = before.lockedUntil - Date.now();
    if (wait > 0) throw new UserError(`Too many wrong PINs. Try again in ${waitText(wait)}.`);
    // Strangers must not use up the tries of those who belong here.
    if (!known) this.#pinChecks.take();
    const isRight = await matches(pin, isUnknown ? await NOBODY : account.pin);
    const after = isRight && !isUnknown ? NONE : oneMore(before);
    if (isUnknown) remember(this.#unknownNames, account, after);
    else if (after.failures === before.failures) return;
    else if (known) await this.#store.logins.setFailures(secretKey(device), account.id, after);
    else await this.#store.accounts.setFailures(account.id, after);
    if (after === NONE) return;
    this.#countWrong(address);
    throw new UserError(known ? 'That PIN is wrong.' : WRONG_LOGIN);
  }

  #recentlyWrong(address: string): readonly number[] {
    return (this.#wrongFrom.get(address) ?? []).filter((time) => Date.now() - time < HOUR);
  }

  #countWrong(address: string | null): void {
    if (address !== null) remember(this.#wrongFrom, address, [...this.#recentlyWrong(address), Date.now()]);
  }

  /** Stops somebody who tries many accounts from one place. */
  #checkAddress(address: string | null): void {
    if (address === null) return;
    const wrong = this.#recentlyWrong(address);
    if (wrong.length >= TRIES_PER_ADDRESS) throw new UserError(`Too many wrong tries from your network. Try again in ${waitText(wrong[0]! + HOUR - Date.now())}.`);
  }
}
