import { CAR_COLORS, type RaceView, type WatchMode } from '../../shared/protocol.ts';
import { MAX_PLAYERS, MIN_PLAYERS } from '../../shared/rules/race.ts';
import { zoneKindsOf } from '../../shared/rules/track.ts';
import { ratingText } from '../account.ts';
import { aiLabel } from '../ai.ts';
import { account, page, send, state } from '../app.ts';
import { drawTrack, penStyle } from '../board.ts';
import { timeDetail, timeName } from '../clock.ts';
import { el, plural } from '../dom.ts';
import { carBadge, garageButton } from '../garage.ts';
import { goHome } from '../navigation.ts';
import { reportNames } from '../reports.ts';
import { buildButton, buildText, CAR_RULE_TEXTS, updateBuild } from '../upgrades.ts';
import { zonesText } from '../zones.ts';
import { showWithChat } from '../race/chat.ts';
import { currentJoinForm, dropJoinForm, keepJoinForm } from './join-form.ts';
import { aiPicker, inviteFriends, linkToJoin } from './parts.ts';
import { setupButton, updateSetup } from './setup.ts';

const WATCH_NAMES: Record<WatchMode, string> = { everyone: 'Everyone on this server', friends: 'Friends of the players', nobody: 'Only the players' };

export function showLobby(view: RaceView): void {
  account.hideInvites((code) => code === view.code);
  state.raceState = null;
  state.board = null;
  document.title = `Race ${view.code}`;
  const joined = view.seats.some((s) => s.yours);
  const room = Math.min(MAX_PLAYERS, view.track.starts.length) - view.seats.length;

  const actions: HTMLElement[] = [];
  if (joined || room === 0) dropJoinForm();
  else keepJoinForm(view.code, room, 'Join this race');
  const joinForm = currentJoinForm();
  if (joinForm) actions.push(joinForm);
  if (joined && room > 0) actions.push(...inviteFriends(view.seats));
  if (view.youHost && room > 0) actions.push(aiPicker());
  if (view.youHost) {
    const watch = el('select', { id: 'watch' }, ...Object.entries(WATCH_NAMES).map(([value, textContent]) => el('option', { value, textContent, selected: value === view.watch })));
    watch.onchange = () => send({ type: 'setWatch', watch: watch.value as WatchMode });
    actions.push(el('div', { className: 'field' }, el('label', { htmlFor: 'watch', textContent: 'Who can see this race' }), watch, el('p', { className: 'hint', textContent: 'Anyone with the link or the code can still join.' })));
    const start = el('button', { type: 'button', className: 'primary', textContent: 'Start race', disabled: view.seats.length < MIN_PLAYERS });
    start.onclick = () => send({ type: 'start' });
    actions.push(start);
    if (view.seats.length < MIN_PLAYERS) actions.push(el('p', { className: 'hint', textContent: 'Add an AI opponent or wait for another player to start.' }));
  } else if (joined) {
    actions.push(el('p', { className: 'hint', textContent: `Waiting for ${view.seats.find((s) => !s.ai)!.name} to start the race. Who can see it: ${WATCH_NAMES[view.watch].toLowerCase()}.` }));
  }
  const back = el('button', { type: 'button', className: 'quiet', textContent: joined ? 'Leave race' : 'Back' });
  back.onclick = () => (joined ? send({ type: 'leave' }) : goHome());
  actions.push(back, ...(account.me ? [reportNames(view.code, send)] : []));

  page.className = 'page lobby';
  showWithChat(view,
    el('section', { className: 'panel' },
      el('h1', { textContent: `Race ${view.code}` }),
      el('p', { textContent: `${view.track.name}, ${plural(view.laps, 'lap')}` }),
      el('p', { textContent: view.time === 'none' ? 'No time limit' : `${timeName(view.time)}: ${timeDetail(view.time)}` }),
      el('p', { textContent: zonesText(zoneKindsOf([view.track])) }),
      view.cars !== 'same' && el('p', { textContent: CAR_RULE_TEXTS[view.cars] }),
      view.time !== 'none' && el('p', { textContent: view.rated ? `Rated: the result changes your ${timeName(view.time)} rating.` : (view.unratedReason ?? 'Not rated') }),
      view.youHost && setupButton(view),
      el('div', { className: 'seats' }, ...view.seats.map((s, i) => seatLabel(view, i, s.rating && el('span', { className: 'stat' }, el('b', { textContent: ratingText(s.rating) })), el('span', { className: 'hint', textContent: s.ai ? aiLabel(s.ai) : s.yours ? 'this screen' : s.connected ? 'ready' : 'disconnected' }), ...removeButton(view, i), s.build && el('span', { className: 'hint build', textContent: buildText(s.build) }), ...colorPicker(view, i)))),
      ...linkToJoin(),
      ...actions),
    drawTrack(view.track));
  updateBuild(view);
  updateSetup(view);
}

function colorPicker(view: RaceView, seat: number): HTMLElement[] {
  const { yours, color, name } = view.seats[seat]!;
  if (!yours) return [];
  return [el('div', { className: 'colors', role: 'group', ariaLabel: `Car color for ${name}` }, ...CAR_COLORS.map((c) => {
    const holder = view.seats.find((s, i) => i !== seat && s.color === c && !s.ai);
    const button = el('button', { type: 'button', className: 'color', style: penStyle(c), disabled: holder !== undefined, title: holder ? `${c}, taken by ${holder.name}` : c, ariaLabel: c });
    button.setAttribute('aria-pressed', String(c === color));
    button.onclick = () => send({ type: 'setColor', seat, color: c });
    return button;
  }), view.cars === 'all' && account.me ? buildButton(view, seat) : view.seats[seat]!.account && garageButton('Change car'))];
}

function removeButton(view: RaceView, seat: number): HTMLElement[] {
  if (!view.youHost || !view.seats[seat]!.ai) return [];
  const button = el('button', { type: 'button', className: 'quiet remove', textContent: 'Remove', ariaLabel: `Remove ${view.seats[seat]!.name}` });
  button.onclick = () => send({ type: 'removeAi', seat });
  return [button];
}

function seatLabel(view: RaceView, i: number, ...details: (Node | null | false)[]): HTMLElement {
  return el('div', { className: 'seat' },
    carBadge(view.seats[i]!.look, view.seats[i]!.color, i + 1),
    el('strong', { textContent: view.seats[i]!.name }),
    ...details);
}
