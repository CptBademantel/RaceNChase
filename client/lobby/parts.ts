import { AI_LEVELS, type AiLevel } from '../../shared/protocol.ts';
import { friendStatus } from '../account.ts';
import { account, send } from '../app.ts';
import { el } from '../dom.ts';

// What the lobbies of races and tournaments have in common.

let aiLevel: AiLevel = 'medium';

export function aiPicker(): HTMLElement {
  const level = el('select', { ariaLabel: 'AI strength' }, ...AI_LEVELS.map((l) => el('option', { value: l, textContent: l[0]!.toUpperCase() + l.slice(1), selected: l === aiLevel })));
  level.onchange = () => (aiLevel = AI_LEVELS.find((l) => l === level.value) ?? aiLevel);
  const add = el('button', { type: 'button', textContent: 'Add AI opponent' });
  add.onclick = () => send({ type: 'addAi', level: aiLevel });
  return el('div', { className: 'field' }, level, add);
}

export function linkToJoin(): (HTMLElement | false)[] {
  const link = el('input', { value: location.href, readOnly: true, id: 'link' });
  link.onclick = () => link.select();
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  return [
    el('div', { className: 'field' }, el('label', { htmlFor: 'link', textContent: 'Link to join' }), link),
    local && el('p', { className: 'hint', textContent: 'This link only works on this machine. For other devices, open the game with the network address of the server instead of localhost.' }),
  ];
}

export function inviteFriends(players: readonly { readonly name: string; readonly account: boolean }[]): HTMLElement[] {
  const { me } = account;
  const friends = (me?.friends ?? []).filter((f) => !players.some((p) => p.account && p.name === f.name));
  if (!me || friends.length === 0) return [];
  // Those who can come right now are first.
  const order = [...friends.filter((f) => f.online), ...friends.filter((f) => !f.online)];
  return [el('h3', { textContent: 'Invite friends' }), el('div', { className: 'names' }, ...order.map((f) => {
    const invite = me.invited.find((i) => i.name === f.name);
    const button = el('button', { type: 'button', textContent: invite?.declined ? 'Declined' : invite ? 'Invited' : 'Invite', disabled: invite !== undefined });
    button.onclick = () => send({ type: 'invite', name: f.name });
    return el('div', { className: 'person' }, el('div', { className: f.online ? 'online' : '' }, el('strong', { textContent: f.name }), ' ', el('span', { className: 'hint', textContent: friendStatus(f) })), button);
  }))];
}
