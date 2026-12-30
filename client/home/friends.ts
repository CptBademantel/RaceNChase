import type { FriendView, InviteView, MeView } from '../../shared/protocol.ts';
import { friendStatus, inviteText } from '../account.ts';
import { account, send } from '../app.ts';
import { el } from '../dom.ts';

/** What waits for an answer. Screen readers hear of it, as they do of the bar with invites on the other pages. */
const news = el('div', { className: 'friend-rows', role: 'status' });
const friendList = el('div', { className: 'friend-rows' });

function button(text: string, onclick: () => void, className = ''): HTMLButtonElement {
  const result = el('button', { type: 'button', textContent: text, className });
  result.onclick = onclick;
  return result;
}

const inviteRow = (invite: InviteView): HTMLElement => el('div', { className: 'person friend-news' },
  el('span', { textContent: inviteText(invite) }),
  button('Look', () => send({ type: 'open', code: invite.code }), 'primary'),
  button('No thanks', () => send({ type: 'declineInvite', code: invite.code }), 'quiet'));

const requestRow = (name: string): HTMLElement => el('div', { className: 'person friend-news' },
  el('span', {}, el('strong', { textContent: name }), ' wants to be your friend.'),
  button('Accept', () => send({ type: 'addFriend', name }), 'primary'),
  button('Decline', () => send({ type: 'removeFriend', name }), 'quiet'));

function onlineRow(friend: FriendView): HTMLElement {
  const { name, race, watch } = friend;
  return el('div', { className: 'person' },
    el('div', { className: 'online' }, el('strong', { textContent: name }), ' ', el('span', { className: 'hint', textContent: friendStatus(friend) })),
    race !== null && button(watch ? 'Watch' : 'Go to race', () => send({ type: 'open', code: race })));
}

const hint = (text: string): HTMLElement => el('p', { className: 'hint', textContent: text });

function friendRows({ friends, asked }: MeView): HTMLElement[] {
  const online = friends.filter((f) => f.online);
  const offline = friends.filter((f) => !f.online);
  return [
    ...(friends.length === 0 ? [hint('No friends yet. Add someone by the name of their account.')]
      : online.length === 0 ? [hint('None of your friends are online right now.')]
      : online.map(onlineRow)),
    ...(offline.length > 0 ? [hint(`Offline: ${offline.map((f) => f.name).join(', ')}`)] : []),
    ...(asked.length > 0 ? [hint(`Not answered yet: ${asked.join(', ')}`)] : []),
  ];
}

/** Call when something about the account or its friends has changed. */
export function updateFriends(): void {
  const { me } = account;
  news.replaceChildren(...(me ? [...me.invites.map(inviteRow), ...me.asking.map(requestRow)] : []));
  friendList.replaceChildren(...(me ? friendRows(me) : [hint('Log in to add friends, see who is online and get their invites.')]));
}

/** Who is online and what friends want, at a glance. The account window has the rest. */
export function friendsPanel(): HTMLElement {
  updateFriends();
  return el('section', { className: 'panel friends' },
    el('div', { className: 'friends-title' }, el('h1', { textContent: 'Friends' }),
      button(account.me ? 'Add or manage' : 'Log in', () => account.open())),
    news, friendList);
}
