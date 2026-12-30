import { MAX_NAME_LENGTH, PIN_LENGTH, type ClientMessage, type FriendView, type InviteView, type MeView } from '../shared/protocol.ts';
import { RATED_MODES, SETTLED_AFTER, type Rating } from '../shared/rules/rating.ts';
import { timeName } from './clock.ts';
import { el, sureButton } from './dom.ts';

/** A question mark says that the rating is still a first guess, as chess sites do. */
export const ratingText = ({ value, races }: Rating): string => (races < SETTLED_AFTER ? `${value}?` : String(value));

export const changeText = (change: number): string => (change < 0 ? `−${-change}` : `+${change}`);

export const friendStatus = (friend: FriendView): string => (friend.race ? 'in a race' : friend.online ? 'online' : 'offline');

const inviteText = (i: InviteView): string =>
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

/** The button in the header, the window behind it with login, ratings and friends, and the bar with invites. */
export class AccountMenu {
  readonly button = el('button', { type: 'button', className: 'account-button', textContent: 'Log in', title: 'Account, friends and ratings' });
  readonly invites = el('div', { className: 'invites', role: 'status' });
  readonly #dialog = el('dialog', { className: 'account' });
  readonly #problem = el('p', { className: 'account-problem', role: 'alert' });
  /** The part that changes when friends come and go. The forms around it stay, with what has been typed. */
  readonly #lists = el('div', { className: 'account-lists' });
  readonly #send: (message: ClientMessage) => boolean;
  #me: MeView | null = null;
  /** Which invites the bar above the page leaves out. The window always has all of them. */
  #hidden: (code: string) => boolean = () => false;

  constructor(send: (message: ClientMessage) => boolean) {
    this.#send = (message) => {
      this.#say('');
      const sent = send(message);
      if (!sent) this.#say('The server is out of reach. Try again in a moment.');
      return sent;
    };
    this.button.onclick = () => {
      this.#build(false);
      this.#dialog.showModal();
    };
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

  update(me: MeView | null): void {
    const before = this.#me;
    this.#me = me;
    const news = me ? me.invites.length + me.asking.length : 0;
    this.button.replaceChildren(el('span', { textContent: me?.name ?? 'Log in' }), ...(news > 0 ? [el('b', { className: 'badge', textContent: String(news), ariaLabel: `${news} new` })] : []));
    this.hideInvites(this.#hidden);
    if (before?.name !== me?.name) this.#build(false);
    else this.#fillLists();
  }

  hideInvites(hidden: (code: string) => boolean): void {
    this.#hidden = hidden;
    this.invites.replaceChildren(...(this.#me?.invites ?? []).filter((i) => !hidden(i.code)).map((i) => this.#inviteRow(i)));
  }

  /** Shows a message from the server inside the window. Returns false when the window is closed. */
  say(text: string): boolean {
    if (this.isOpen) this.#say(text);
    return this.isOpen;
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

  #build(create: boolean): void {
    this.#say('');
    const close = button('Close', () => this.#dialog.close(), 'quiet');
    const title = this.#me?.name ?? (create ? 'Create an account' : 'Log in');
    this.#dialog.ariaLabel = title;
    this.#dialog.replaceChildren(el('div', { className: 'account-body' },
      el('div', { className: 'account-title' }, el('h1', { textContent: title }), close),
      ...(this.#me ? this.#account() : this.#login(create))));
  }

  #login(create: boolean): HTMLElement[] {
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
      this.#send({ type: create ? 'register' : 'login', name: name.input.value, pin: pin.input.value });
    };
    return [form, button(create ? 'I already have an account' : 'Create an account instead', () => this.#build(!create), 'quiet')];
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

    this.#fillLists();
    return [
      this.#problem,
      this.#lists,
      add,
      el('details', {}, el('summary', { textContent: 'Change PIN' }), change),
      button('Log out', () => this.#send({ type: 'logout' })),
    ];
  }

  #fillLists(): void {
    const me = this.#me;
    if (!me) return;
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
