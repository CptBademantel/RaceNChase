import { MAX_NAME_LENGTH, MAX_NOTE_LENGTH, PIN_LENGTH, type AdminView, type ClientMessage, type FriendView, type InviteView, type LinkKind, type MeView, type ServerMessage } from '../shared/protocol.ts';
import { RATED_MODES, SETTLED_AFTER, type Rating } from '../shared/rules/rating.ts';
import { reportRows } from './reports.ts';
import { timeName } from './clock.ts';
import { garminForm } from './garmin.ts';
import { el, plural, sureButton } from './dom.ts';

/** A question mark says that the rating is still a first guess, as chess sites do. */
export const ratingText = ({ value, races }: Rating): string => (races < SETTLED_AFTER ? `${value}?` : String(value));

export const changeText = (change: number): string => (change < 0 ? `−${-change}` : `+${change}`);

export const friendStatus = (friend: FriendView): string => (friend.race ? 'in a race' : friend.online ? 'online' : 'offline');

export const inviteText = (i: InviteView): string =>
  i.tournament !== null ? `${i.from} invites you to the tournament ${i.tournament}, ${timeName(i.time)}.` : `${i.from} invites you to race on ${i.trackName}, ${i.laps} ${i.laps === 1 ? 'lap' : 'laps'}, ${i.time === 'none' ? 'no time limit' : timeName(i.time)}.`;

function button(text: string, onclick: () => void, className = ''): HTMLButtonElement {
  const result = el('button', { type: 'button', textContent: text, className });
  result.onclick = onclick;
  return result;
}

function field(label: string, props: Partial<HTMLInputElement>): { row: HTMLElement; input: HTMLInputElement } {
  const input = el('input', { required: true, ...props } as object);
  return { row: el('label', { className: 'stacked' }, label, input), input };
}

const pinField = (label: string, isNew: boolean): { row: HTMLElement; input: HTMLInputElement } =>
  field(label, {
    type: 'password', inputMode: 'numeric', autocomplete: isNew ? 'new-password' : 'current-password',
    minLength: PIN_LENGTH, maxLength: PIN_LENGTH, pattern: `[0-9]{${PIN_LENGTH}}`, title: `${PIN_LENGTH} digits`,
  });

/** Says so in the form when the two new PINs differ. */
function mustMatch(pin: HTMLInputElement, again: HTMLInputElement): void {
  const check = (): void => again.setCustomValidity(pin.value === again.value ? '' : 'The two PINs are not the same.');
  pin.addEventListener('input', check);
  again.addEventListener('input', check);
}

/** A link that makes an account or sets a new PIN. The secret is behind the #, which browsers never send to a server by themselves. */
export interface AccountLink {
  readonly kind: LinkKind;
  readonly secret: string;
}

const LINK_START: Record<LinkKind, string> = { account: '#invite-', pin: '#pin-' };

export function linkInAddress(): AccountLink | null {
  const [, start, secret] = /^(#invite-|#pin-)([0-9a-f]{32})$/.exec(location.hash) ?? [];
  return secret ? { kind: start === LINK_START.pin ? 'pin' : 'account', secret } : null;
}

const dayAndTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The button in the header, the window behind it with login, ratings and friends, and the bar with invites. */
export class AccountMenu {
  readonly button = el('button', { type: 'button', className: 'account-button', textContent: 'Log in', title: 'Account, friends and ratings' });
  readonly invites = el('div', { className: 'invites', role: 'status' });
  readonly #dialog = el('dialog', { className: 'account' });
  readonly #problem = el('p', { className: 'account-problem', role: 'alert' });
  /** The part that changes when friends come and go. The forms around it stay, with what has been typed. */
  readonly #lists = el('div', { className: 'account-lists' });
  /** Invites and players, for admins. */
  readonly #adminLists = el('div', { className: 'account-lists' });
  #adminTimer = 0;
  readonly #adminTitle = el('summary');
  /** The link that was just made. It cannot be shown again later. */
  readonly #newLink = el('div', { className: 'account-lists' });
  readonly #send: (message: ClientMessage) => boolean;
  #me: MeView | null = null;
  /** Whether the window came up on the way to something else, which goes on after the login. */
  #isOnTheWay = false;
  /** Which invites the bar above the page leaves out. The window always has all of them. */
  #hidden: (code: string) => boolean = () => false;

  constructor(send: (message: ClientMessage) => boolean) {
    this.#send = (message) => {
      this.#say('');
      const sent = send(message);
      if (!sent) this.#say('The server is out of reach. Try again in a moment.');
      return sent;
    };
    this.button.onclick = () => this.open();
    // A click on the dimmed page around the window lands on the dialog itself.
    this.#dialog.onclick = (event) => {
      if (event.target === this.#dialog) this.#dialog.close();
    };
    document.body.append(this.#dialog);
  }

  get me(): MeView | null {
    return this.#me;
  }

  get isOpen(): boolean {
    return this.#dialog.open;
  }

  open(): void {
    this.#isOnTheWay = false;
    this.#build(false);
    this.#dialog.showModal();
  }

  /** Lets a guest create an account for something that needs one, and says what that is. */
  offer(why: string): void {
    this.#isOnTheWay = true;
    this.#build(true, why);
    this.#dialog.showModal();
  }

  update(me: MeView | null): void {
    const before = this.#me;
    this.#me = me;
    const news = me ? me.invites.length + me.asking.length + (me.admin?.reports.length ?? 0) : 0;
    this.button.replaceChildren(el('span', { textContent: me?.name ?? 'Log in' }), ...(news > 0 ? [el('b', { className: 'badge', textContent: String(news), ariaLabel: `${news} new` })] : []));
    this.hideInvites(this.#hidden);
    if (me && this.#isOnTheWay) {
      this.#isOnTheWay = false;
      this.#dialog.close();
    }
    if (before?.name !== me?.name || !before?.admin !== !me?.admin) this.#build(false);
    else this.#fillLists();
  }

  hideInvites(hidden: (code: string) => boolean): void {
    this.#hidden = hidden;
    this.invites.replaceChildren(...(this.#me?.invites ?? []).filter((i) => !hidden(i.code)).map((i) => this.#inviteRow(i)));
  }

  /** Shows a message from the server next to the form it is about. Returns false when there is none on the screen. */
  say(text: string): boolean {
    const isShown = this.isOpen || (this.#problem.isConnected && !this.#dialog.contains(this.#problem));
    if (isShown) this.#say(text);
    return isShown;
  }

  /** The page for somebody who has to log in before anything else, or who comes with a link. */
  gate(link: AccountLink | null): HTMLElement[] {
    this.#dialog.close();
    this.#say('');
    if (link?.kind === 'pin') return [el('h1', { textContent: 'Choose a new PIN' }), this.#pinForm(link.secret)];
    if (link) return [el('h1', { textContent: 'You are invited' }), el('p', { textContent: 'Create your account to play. Next time, log in with this name and PIN.' }), this.#loginForm(true, link.secret),
      // Without a link in the address, the page finds out by itself what to show.
      button('I already have an account', () => (location.hash = ''), 'quiet')];
    return [
      el('h1', { textContent: 'Log in' }),
      this.#loginForm(false),
      el('p', { className: 'hint', textContent: 'No account yet? This server is invite-only, so ask the person who runs it for a link.' }),
    ];
  }

  /** Shows a link that an admin asked for. */
  showLink({ kind, link, note, expiresAt }: Extract<ServerMessage, { type: 'link' }>): void {
    const url = el('input', { value: `${location.origin}${location.pathname}${LINK_START[kind]}${link}`, readOnly: true, ariaLabel: 'The link' });
    url.onclick = () => url.select();
    const copy = button('Copy', () => {
      url.select();
      // The clipboard is only there on https and localhost. Elsewhere the link is at least selected.
      void navigator.clipboard?.writeText(url.value).then(() => (copy.textContent = 'Copied'));
    }, 'primary');
    const whom = kind === 'pin' ? `${note} can choose a new PIN with this link.` : `Send this link to ${note || 'one person'}.`;
    this.#newLink.replaceChildren(
      el('p', { textContent: `${whom} It works once, until ${dayAndTime.format(expiresAt)}, and is only shown now.` }),
      el('div', { className: 'new-link' }, url, copy));
    this.#newLink.scrollIntoView({ block: 'nearest' });
  }

  #say(text: string): void {
    this.#problem.textContent = text;
  }

  #open(code: string): void {
    if (this.#send({ type: 'open', code })) this.#dialog.close();
  }

  #inviteRow(invite: InviteView): HTMLElement {
    return el('div', { className: 'person' },
      el('span', { textContent: inviteText(invite) }),
      button('Look', () => this.#open(invite.code), 'primary'),
      button('No thanks', () => this.#send({ type: 'declineInvite', code: invite.code }), 'quiet'));
  }

  #build(create: boolean, why?: string): void {
    this.#say('');
    const close = button('Close', () => this.#dialog.close(), 'quiet');
    const title = this.#me?.name ?? (create ? 'Create an account' : 'Log in');
    this.#dialog.ariaLabel = title;
    this.#dialog.replaceChildren(el('div', { className: 'account-body' },
      el('div', { className: 'account-title' }, el('h1', { textContent: title }), close),
      why !== undefined && el('p', { textContent: why }),
      ...(this.#me ? this.#account() : this.#login(create, why))));
  }

  #login(create: boolean, why?: string): HTMLElement[] {
    return [this.#loginForm(create), button(create ? 'I already have an account' : 'Create an account instead', () => this.#build(!create, why), 'quiet')];
  }

  #pinForm(link: string): HTMLElement {
    const pin = pinField(`New PIN, ${PIN_LENGTH} digits`, true);
    const again = pinField('Repeat the new PIN', true);
    mustMatch(pin.input, again.input);
    const form = el('form', {}, pin.row, again.row, this.#problem, el('button', { type: 'submit', className: 'primary', textContent: 'Save and log in' }));
    form.onsubmit = (event) => {
      event.preventDefault();
      this.#send({ type: 'usePinLink', link, pin: pin.input.value });
    };
    return form;
  }

  #loginForm(create: boolean, link?: string): HTMLElement {
    const name = field('Name', { autocomplete: 'username', maxLength: MAX_NAME_LENGTH, minLength: 2 });
    const pin = pinField(create ? `PIN, ${PIN_LENGTH} digits` : 'PIN', create);
    const again = pinField('Repeat the PIN', true);
    if (create) mustMatch(pin.input, again.input);
    const form = el('form', {}, name.row, pin.row, create && again.row, this.#problem,
      el('button', { type: 'submit', className: 'primary', textContent: create ? 'Create account' : 'Log in' }),
      el('p', { className: 'hint', textContent: create
        ? 'There is no email, so remember your PIN. If you forget it, only the person who runs this server can give you a new one.'
        : 'Forgot your PIN? Ask the person who runs this server for a new one.' }));
    form.onsubmit = (event) => {
      event.preventDefault();
      const who = { name: name.input.value, pin: pin.input.value };
      this.#send(create ? { type: 'register', ...who, ...(link ? { link } : {}) } : { type: 'login', ...who });
    };
    return form;
  }

  #account(): HTMLElement[] {
    const name = field('Add a friend by name', { autocomplete: 'off', maxLength: MAX_NAME_LENGTH });
    const add = el('form', { className: 'add-friend' }, name.row, el('button', { type: 'submit', textContent: 'Ask' }));
    add.onsubmit = (event) => {
      event.preventDefault();
      if (this.#send({ type: 'addFriend', name: name.input.value })) name.input.value = '';
    };

    const old = pinField('Current PIN', false);
    const pin = pinField(`New PIN, ${PIN_LENGTH} digits`, true);
    const again = pinField('Repeat the new PIN', true);
    mustMatch(pin.input, again.input);
    const change = el('form', {}, old.row, pin.row, again.row, el('button', { type: 'submit', textContent: 'Change PIN' }),
      el('p', { className: 'hint', textContent: 'This logs out your other devices.' }));
    change.onsubmit = (event) => {
      event.preventDefault();
      this.#send({ type: 'changePin', old: old.input.value, pin: pin.input.value });
      change.reset();
    };

    this.#newLink.replaceChildren();
    this.#fillLists();
    return [
      this.#problem,
      this.#lists,
      add,
      ...(this.#me?.admin ? [this.#admin()] : []),
      garminForm(this.#send),
      el('details', {}, el('summary', { textContent: 'Change PIN' }), change),
      this.#deletion(),
      button('Log out', () => this.#send({ type: 'logout' })),
    ];
  }

  #deletion(): HTMLElement {
    const pin = pinField('Current PIN', false);
    const form = el('form', {}, el('p', { textContent: 'This deletes your name, PIN, friends, ratings and best runs for good, and you leave the races and tournaments that are still running. Tracks you drew stay, but nobody can change them any more.' }),
      pin.row, el('button', { type: 'submit', className: 'sure', textContent: 'Delete my account' }));
    form.onsubmit = (event) => {
      event.preventDefault();
      this.#send({ type: 'deleteAccount', pin: pin.input.value });
      form.reset();
    };
    return el('details', {}, el('summary', { textContent: 'Delete account' }), form);
  }

  #admin(): HTMLElement {
    const note = field('Invite somebody. Who is it for?', { autocomplete: 'off', maxLength: MAX_NOTE_LENGTH });
    const invite = el('form', { className: 'add-friend' }, note.row, el('button', { type: 'submit', textContent: 'Make link' }));
    invite.onsubmit = (event) => {
      event.preventDefault();
      if (this.#send({ type: 'makeLink', note: note.input.value.trim() })) note.input.value = '';
    };
    const search = field('Find a player', { type: 'search', required: false, autocomplete: 'off', maxLength: MAX_NAME_LENGTH });
    this.#send({ type: 'findPlayers', text: '' });
    search.input.oninput = () => this.#send({ type: 'findPlayers', text: search.input.value });
    return el('details', { className: 'admin' }, this.#adminTitle, invite, this.#newLink, search.row, this.#adminLists);
  }

  /** On a busy server there is news all the time. It waits while a button asks whether the admin is sure. */
  #refreshAdminLists(): void {
    clearTimeout(this.#adminTimer);
    const admin = this.#me?.admin;
    if (!admin) return;
    if (this.#adminLists.querySelector('.sure')) this.#adminTimer = window.setTimeout(() => this.#refreshAdminLists(), 500);
    else this.#fillAdminLists(admin);
  }

  #fillAdminLists({ links, reports, playerCount, players }: AdminView): void {
    this.#adminTitle.replaceChildren('Reports, invites and players', ...(reports.length > 0 ? [' ', el('b', { className: 'badge', textContent: String(reports.length), ariaLabel: plural(reports.length, 'report') })] : []));
    this.#adminLists.replaceChildren(
      ...(reports.length > 0 ? [el('h2', { textContent: 'Reports' })] : []),
      ...reportRows(reports, this.#me?.name ?? '', this.#send, (code) => this.#open(code)),
      ...(links.length > 0 ? [el('h2', { textContent: 'Open links' })] : []),
      ...links.map((l) => el('div', { className: 'person' },
        el('div', {}, el('strong', { textContent: l.note || 'Somebody' }), ' ',
          el('span', { className: 'hint', textContent: `${l.kind === 'pin' ? 'new PIN' : 'new account'}, until ${dayAndTime.format(l.expiresAt)}` })),
        button('Cancel', () => this.#send({ type: 'cancelLink', id: l.id }), 'quiet'))),
      el('h2', { textContent: `Players, ${playerCount} in all` }),
      ...players.map((p) => el('div', { className: 'person' },
        el('div', { className: p.online ? 'online' : '' }, el('strong', { textContent: p.name }), ' ',
          el('span', { className: 'hint', textContent: p.admin ? 'admin' : p.blocked ? 'blocked' : '' })),
        !p.blocked && !p.admin && sureButton('New PIN', 'Make link?', () => this.#send({ type: 'makePinLink', name: p.name })),
        p.blocked && button('Unblock', () => this.#send({ type: 'block', name: p.name, blocked: false }), 'quiet'),
        p.admin && p.name !== this.#me?.name && sureButton('No longer admin', 'Really?', () => this.#send({ type: 'setAdmin', name: p.name, admin: false })),
        !p.blocked && !p.admin && sureButton('Make admin', 'Really?', () => this.#send({ type: 'setAdmin', name: p.name, admin: true })),
        !p.blocked && !p.admin && sureButton('Block', 'Really block?', () => this.#send({ type: 'block', name: p.name, blocked: true })))));
  }

  #fillLists(): void {
    const me = this.#me;
    if (!me) return;
    this.#refreshAdminLists();
    const section = (title: string, rows: HTMLElement[]): HTMLElement[] => (rows.length > 0 ? [el('h2', { textContent: title }), ...rows] : []);
    this.#lists.replaceChildren(
      el('div', { className: 'ratings' }, ...RATED_MODES.map((mode) => {
        const rating = me.ratings[mode];
        return el('div', {}, el('span', { className: 'hint', textContent: timeName(mode) }), el('b', { textContent: ratingText(rating) }),
          el('span', { className: 'hint', textContent: `${rating.races} rated ${rating.races === 1 ? 'race' : 'races'}` }));
      })),
      el('p', { className: 'hint', textContent: `A question mark means fewer than ${SETTLED_AFTER} rated races, so the rating still moves fast.` }),
      ...section('Invites', me.invites.map((i) => this.#inviteRow(i))),
      ...section('Wants to be your friend', me.asking.map((name) => el('div', { className: 'person' },
        el('strong', { textContent: name }),
        button('Accept', () => this.#send({ type: 'addFriend', name }), 'primary'),
        button('Decline', () => this.#send({ type: 'removeFriend', name }), 'quiet')))),
      el('h2', { textContent: 'Friends' }),
      ...(me.friends.length === 0 ? [el('p', { className: 'hint', textContent: 'No friends yet. Ask someone below by the name of their account.' })] : []),
      ...me.friends.map((f) => this.#friendRow(f)),
      ...me.asked.map((name) => el('div', { className: 'person' },
        el('strong', { textContent: name }),
        el('span', { className: 'hint', textContent: 'has not answered yet' }),
        button('Take back', () => this.#send({ type: 'removeFriend', name }), 'quiet'))));
  }

  #friendRow(friend: FriendView): HTMLElement {
    const { name, race, watch } = friend;
    return el('div', { className: 'person' },
      el('div', { className: friend.online ? 'online' : '' },
        el('strong', { textContent: name }), ' ',
        el('span', { className: 'hint', textContent: friendStatus(friend) }),
        el('div', { className: 'hint', textContent: RATED_MODES.map((m) => `${timeName(m)} ${ratingText(friend.ratings[m])}`).join(', ') })),
      race !== null && button(watch ? 'Watch' : 'Go to race', () => this.#open(race)),
      sureButton('Remove', 'Really remove?', () => this.#send({ type: 'removeFriend', name })));
  }
}
