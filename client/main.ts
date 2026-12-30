import { AI_LEVELS, CAR_COLORS, MAX_NAME_LENGTH, type AiLevel, type ClientMessage, type RaceSummary, type RaceView, type Rival, type ServerMessage, type TournamentView, type TrackView, type WatchMode } from '../shared/protocol.ts';
import { ACCELS, isOver, MAX_LAPS, MAX_PLAYERS, MIN_PLAYERS, moveOptions, movesLater, replay, speedOf, type Accel, type Car, type RaceEvent, type RaceState } from '../shared/rules/race.ts';
import { Standings } from '../shared/rules/standings.ts';
import { TIME_MODES, type TimeMode } from '../shared/rules/time.ts';
import { zoneAt } from '../shared/rules/steering.ts';
import { withZones, zoneKindsOf, type Track } from '../shared/rules/track.ts';
import { AccountMenu, changeText, friendStatus, linkInAddress, ratingText } from './account.ts';
import { Board, drawTrack, GHOST_COLOR, penStyle } from './board.ts';
import { Clocks, countdown, timeChoices, timeDetail, timeName } from './clock.ts';
import { Connection } from './connection.ts';
import { el, sureButton } from './dom.ts';
import { Editor, forgetDrawing } from './editor.ts';
import { bestRunRows, ghostNow, newBests, soloResult } from './ghost.ts';
import { siteHeader } from './header.ts';
import { tournamentForm, tournamentPage, tournamentRows } from './tournament.ts';
import { savedZoneKinds, saveZoneKinds, zoneChoices, zonesText } from './zones.ts';

/** In the address, followed by the id of the track to change, or by "new". */
const EDITOR = '#draw-';
const NEW_TOURNAMENT = '#new-tournament';
const NAMES_KEY = 'race-n-chase-names';
/** Who else plays at this screen while somebody is logged in. */
const GUESTS_KEY = 'race-n-chase-guests';

const app = document.querySelector<HTMLElement>('#app')!;
const notice = el('div', { className: 'notice', role: 'status' });
const page = el('div', { className: 'page' });
const account = new AccountMenu((message) => connection.send(message));
app.append(siteHeader(goHome, account.button), account.invites, notice, page);

let tracks: readonly TrackView[] = [];
/** The track that is picked on the home page. */
let chosenTrack = '';
let editor: Editor | null = null;
let race: RaceView | null = null;
let tournament: TournamentView | null = null;
let raceState: RaceState | null = null;
let board: { code: string; board: Board; standings: Standings } | null = null;
/** True between a click and the server's answer, so a second click does nothing. */
let waiting = false;
/** True while the server wants a login first. */
let locked = false;
const clocks = new Clocks();

const editorInAddress = (): boolean => location.hash.startsWith(EDITOR);
const codeInAddress = (): string => (editorInAddress() || location.hash === NEW_TOURNAMENT || linkInAddress() ? '' : location.hash.slice(1).toUpperCase());
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------- Messages from the server

let noticeTimer = 0;
function showNotice(text: string, stay = false): void {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  notice.classList.toggle('visible', text !== '');
  if (text && !stay) noticeTimer = window.setTimeout(() => showNotice(''), 4000);
}

function receive(message: ServerMessage): void {
  // Must not get in the way of a move that is on its way to the server.
  if (message.type === 'watchers') return updateWatchers(message.code, message.watchers);
  // News about friends does not answer a click.
  if (message.type !== 'me' && message.type !== 'bestRuns') waiting = false;
  switch (message.type) {
    case 'locked':
      locked = true;
      tracks = [];
      account.update(null);
      return showGate();
    case 'welcome':
      locked = false;
      tracks = message.tracks;
      account.update(message.me);
      return followAddress();
    case 'link':
      return account.showLink(message);
    case 'me': {
      const before = account.me?.name;
      account.update(message.me);
      if (linkInAddress() && message.me) followAddress();
      else if (race?.status === 'lobby') showLobby(race);
      else if (tournament?.status === 'lobby') showTournament(tournament);
      else if (page.classList.contains('home')) {
        if (before !== message.me?.name) showHome();
        else askForBestRuns();
      }
      else if (page.classList.contains('cup-setup') && before !== message.me?.name) {
        page.className = 'page';
        showNewTournament();
      }
      return;
    }
    case 'pinChanged':
      account.say('Your PIN is changed.');
      return;
    case 'tracks':
      tracks = message.tracks;
      return updateTracks();
    case 'trackSaved':
      chosenTrack = message.id;
      if (location.hash === `${EDITOR}new`) forgetDrawing();
      goHome();
      return showNotice('Your track is saved. Everyone on this server can race on it.');
    case 'races':
      return updateRaceList(message.races);
    case 'bestRuns':
      return showBestRuns(message);
    case 'tournaments':
      return tournamentList.replaceChildren(...tournamentRows(message.tournaments, (code) => connection.send({ type: 'open', code })));
    case 'tournament':
      if (codeInAddress() !== message.tournament.code) history.pushState(null, '', `#${message.tournament.code}`);
      return showTournament(message.tournament);
    case 'race':
      race = message.race;
      tournament = null;
      if (codeInAddress() !== race.code) history.pushState(null, '', `#${race.code}`);
      return race.status === 'lobby' ? showLobby(race) : showRace(race);
    case 'closed':
      history.replaceState(null, '', location.pathname + location.search);
      return showHome();
    case 'error':
      if (raceState && race && race.status !== 'lobby') showRace(race);
      if (!account.say(message.message)) showNotice(message.message);
      return;
  }
}

const connection = new Connection(receive, (online) => {
  waiting = false;
  showNotice(online ? '' : 'Lost the connection to the server. Trying again…', true);
});

function goHome(): void {
  if (locked) return;
  history.pushState(null, '', location.pathname + location.search);
  connection.send({ type: 'close' });
  showHome();
}

/** Shows the page that the address asks for: a race, the editor or home. */
function followAddress(): void {
  if (linkInAddress() && account.me) {
    // The page that the link opens is still there when it was just used.
    if (!page.classList.contains('gate')) showNotice('You are already logged in, so the link was not used.');
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (locked || linkInAddress()) return showGate();
  if (codeInAddress()) return void connection.send({ type: 'open', code: codeInAddress() });
  connection.send({ type: 'close' });
  if (editorInAddress()) showEditor();
  else if (location.hash === NEW_TOURNAMENT) showNewTournament();
  else showHome();
}

window.addEventListener('popstate', followAddress);

/** Forgets what was on the screen before. */
function leavePage(): void {
  editor = null;
  tournament = null;
  race = null;
  raceState = null;
  board = null;
}

/** The page to log in on, or to use a link for an account. Everything else waits behind it. */
function showGate(): void {
  // Coming back online must not throw away what is in the form.
  if (page.classList.contains('gate') && page.dataset.gate === location.hash) return;
  leavePage();
  document.title = 'Race n Chase';
  page.dataset.gate = location.hash;
  page.className = 'page gate';
  page.replaceChildren(el('section', { className: 'panel account-form' }, ...account.gate(linkInAddress())));
}

// ---------- Home

/** The names to start with. Somebody who is logged in always comes first, under the name of the account. */
function savedNames(): string[] {
  const { me } = account;
  try {
    const names: unknown = JSON.parse(localStorage.getItem(me ? GUESTS_KEY : NAMES_KEY) ?? '');
    if (me && Array.isArray(names) && names.every((n) => typeof n === 'string')) return [me.name, ...names].slice(0, MAX_PLAYERS);
    if (Array.isArray(names) && names.length > 0 && names.every((n) => typeof n === 'string')) return names.slice(0, MAX_PLAYERS);
  } catch {
    // Nothing usable saved yet.
  }
  return me ? [me.name] : ['Player 1', 'Player 2'];
}

/** The list of people playing on this device, used for both creating and joining a race. */
function nameFields(names: string[], limit: number): { element: HTMLElement; read: () => string[] } {
  const { me } = account;
  const list = el('div', { className: 'names' });
  const add = el('button', { type: 'button', className: 'quiet', textContent: 'Add player at this screen' });
  const inputs = (): HTMLInputElement[] => [...list.querySelectorAll('input')];
  const refresh = (): void => {
    const count = inputs().length;
    add.hidden = count >= limit;
    list.querySelectorAll('button').forEach((b) => (b.hidden = count === 1));
    inputs().forEach((input, i) => (input.ariaLabel = `Name ${i + 1}`));
  };
  const addRow = (name: string): HTMLInputElement => {
    const input = el('input', { value: name, maxLength: MAX_NAME_LENGTH, required: true, autocomplete: 'off' });
    const remove = el('button', { type: 'button', className: 'quiet', textContent: 'Remove' });
    const isMe = me !== null && inputs().length === 0;
    input.readOnly = isMe;
    const row = el('div', { className: 'name-row' }, input, !isMe && remove);
    remove.onclick = () => {
      row.remove();
      refresh();
    };
    list.append(row);
    refresh();
    return input;
  };
  names.slice(0, limit).forEach(addRow);
  add.onclick = () => addRow(`Player ${inputs().length + 1}`).select();
  return {
    element: el('div', {}, list, add),
    read: () => {
      const result = inputs().map((i) => i.value.trim());
      localStorage.setItem(me ? GUESTS_KEY : NAMES_KEY, JSON.stringify(me ? result.slice(1) : result));
      return result;
    },
  };
}

const raceList = el('div', { className: 'race-list' });
const tournamentList = el('div', { className: 'race-list' });
const watchList = el('div', { className: 'race-list' });

const trackList = el('div', { className: 'track-choices' });

/** The laps picked on the home page. */
let chosenLaps = 1;
const bestRunList = el('div', { className: 'race-list' });
/** Starts a race of one car with what is picked on the home page. */
let raceAgainst: (rival: Rival) => void = () => {};

function askForBestRuns(): void {
  if (chosenTrack) connection.send({ type: 'bestRuns', trackId: chosenTrack, laps: chosenLaps, zones: chosenZones });
}

function showBestRuns({ trackId, laps, zones, runs }: Extract<ServerMessage, { type: 'bestRuns' }>): void {
  // The player may have picked something else in the meantime.
  if (trackId !== chosenTrack || laps !== chosenLaps || zones.join() !== chosenZones.join()) return;
  bestRunList.replaceChildren(...bestRunRows(runs, account.me !== null, raceAgainst));
}

function updateTracks(): void {
  if (!tracks.some((t) => t.track.id === chosenTrack)) chosenTrack = tracks[0]?.track.id ?? '';
  trackList.replaceChildren(...tracks.map(({ track, yours }) => {
    const input = el('input', { type: 'radio', name: 'track', value: track.id, checked: track.id === chosenTrack });
    input.onchange = () => {
      chosenTrack = track.id;
      askForBestRuns();
    };
    const choice = el('label', { className: 'track-choice' }, input, drawTrackThumb(withZones(track, chosenZones)), el('span', { textContent: track.name }));
    if (!yours) return choice;
    const change = el('button', { type: 'button', className: 'quiet', textContent: 'Change', ariaLabel: `Change ${track.name}` });
    change.onclick = () => openEditor(track.id);
    const remove = sureButton('Delete', 'Really delete?', () => connection.send({ type: 'deleteTrack', id: track.id }));
    remove.ariaLabel = `Delete ${track.name}`;
    return el('div', {}, choice, el('div', { className: 'track-actions' }, change, remove));
  }));
  askForBestRuns();
}

function updateRaceList(races: readonly RaceSummary[]): void {
  const status = (r: RaceSummary): string => {
    if (r.status === 'racing') return r.yours ? 'Continue' : 'Watch';
    if (r.status === 'over') return 'Result';
    return r.yours ? 'Back to lobby' : r.full ? 'Full' : 'Join';
  };
  const show = (list: HTMLElement, shown: readonly RaceSummary[], empty: string): void => list.replaceChildren(
    ...(shown.length === 0
      ? [el('p', { className: 'hint', textContent: empty })]
      : shown.map((r) => {
          const button = el('button', { type: 'button', textContent: status(r), className: r.status === 'lobby' && !r.yours && !r.full ? 'primary' : '' });
          button.onclick = () => connection.send({ type: 'open', code: r.code });
          return el('div', { className: 'race-row' },
            el('div', {},
              el('strong', { textContent: r.players.join(', ') }),
              el('span', { className: 'hint', textContent: `${r.trackName}, ${plural(r.laps, 'lap')}, ${r.time === 'none' ? '' : `${timeName(r.time)}, `}code ${r.code}` })),
            button);
        })),
  );
  const toWatch = (r: RaceSummary): boolean => r.live && !r.yours;
  show(raceList, races.filter((r) => !toWatch(r)), 'No open races. Create one, and it shows up here on every device.');
  show(watchList, races.filter(toWatch), 'Nobody else is racing right now.');
}

/** The time mode picked on the home page. */
let chosenTime: TimeMode = 'none';
let chosenRated = true;

/** The kinds of zones to race with, picked on the home page. */
let chosenZones = savedZoneKinds();

function showHome(): void {
  account.hideInvites(() => false);
  leavePage();
  document.title = 'Race n Chase';

  const names = nameFields(savedNames(), MAX_PLAYERS);
  updateTracks();
  const draw = el('button', { type: 'button', textContent: 'Draw your own track' });
  draw.onclick = () => openEditor('new');
  const rated = el('input', { type: 'checkbox', checked: chosenRated });
  rated.onchange = () => (chosenRated = rated.checked);
  const ratedHint = el('p', { className: 'hint' });
  const refreshRated = (): void => {
    rated.disabled = chosenTime === 'none';
    ratedHint.textContent = !account.me ? 'Log in to play rated races.'
      : chosenTime === 'none' ? 'Only races with a time limit can be rated.'
      : `Counts for your ${timeName(chosenTime)} rating when everyone plays with an account on their own device.`;
  };
  refreshRated();
  const laps = el('select', { id: 'laps' }, ...Array.from({ length: MAX_LAPS }, (_, i) => el('option', { value: String(i + 1), textContent: String(i + 1), selected: i + 1 === chosenLaps })));
  laps.onchange = () => {
    chosenLaps = Number(laps.value);
    askForBestRuns();
  };
  raceAgainst = (against) => connection.send({ type: 'solo', trackId: chosenTrack, laps: chosenLaps, time: chosenTime, zones: chosenZones, name: names.read()[0]!, against });
  const form = el('form', { className: 'panel' },
    el('h1', { textContent: 'New race' }),
    el('fieldset', {}, el('legend', { textContent: 'Track' }), trackList, draw),
    el('div', { className: 'field' }, el('label', { htmlFor: 'laps', textContent: 'Laps' }), laps),
    el('fieldset', {},
      el('legend', { textContent: 'Zones on the track' }),
      zoneChoices(chosenZones, (kinds) => {
        chosenZones = kinds;
        saveZoneKinds(kinds);
        updateTracks();
      }),
      el('p', { className: 'hint', textContent: 'A zone only counts when your move ends in it. Switch off the ones you do not want.' })),
    el('fieldset', {},
      el('legend', { textContent: 'Time' }),
      timeChoices(TIME_MODES, chosenTime, (mode) => {
        chosenTime = mode;
        refreshRated();
      }),
      el('p', { className: 'hint', textContent: 'When your time runs out, your car keeps its speed for that turn. The clock never fills above its starting time.' }),
      account.me && el('label', { className: 'check' }, rated, 'Rated'),
      ratedHint),
    el('fieldset', {},
      el('legend', { textContent: 'Players at this screen' }),
      names.element,
      el('p', { className: 'hint', textContent: 'After you create the race, you can add AI opponents, and others can join from their own device.' })),
    el('button', { type: 'submit', className: 'primary', textContent: 'Create race' }),
    el('section', { className: 'best-runs' },
      el('h2', { textContent: 'Or race a best run' }),
      el('p', { className: 'hint', textContent: 'Drive alone against the ghost of a saved run, with the track, laps, zones and time picked above. The fewest turns win.' }),
      bestRunList));
  form.onsubmit = (event) => {
    event.preventDefault();
    connection.send({ type: 'create', trackId: chosenTrack, laps: chosenLaps, time: chosenTime, rated: chosenRated, zones: chosenZones, names: names.read() });
  };

  const code = el('input', { id: 'code', maxLength: 4, required: true, autocomplete: 'off', className: 'code-input' });
  const joinForm = el('form', { className: 'field' }, el('label', { htmlFor: 'code', textContent: 'Code' }), code, el('button', { type: 'submit', textContent: 'Open' }));
  joinForm.onsubmit = (event) => {
    event.preventDefault();
    connection.send({ type: 'open', code: code.value.trim() });
  };

  const newTournament = el('button', { type: 'button', textContent: 'New tournament' });
  newTournament.onclick = () => {
    history.pushState(null, '', NEW_TOURNAMENT);
    showNewTournament();
  };

  page.className = 'page home';
  page.replaceChildren(
    el('p', { className: 'intro', textContent: 'Your car keeps its speed. Each turn you can only nudge it by one square, so brake before the corner.' }),
    form,
    el('section', { className: 'panel' }, el('h1', { textContent: 'Races on this server' }), raceList, el('h2', { textContent: 'Watch live' }), watchList, joinForm,
      el('h1', { textContent: 'Tournaments' }), tournamentList, el('div', {}, newTournament)));
}

function drawTrackThumb(track: Track): SVGSVGElement {
  const thumb = drawTrack(track);
  thumb.classList.add('thumb');
  thumb.ariaHidden = 'true';
  return thumb;
}

// ---------- Tournaments

function showNewTournament(): void {
  // News about the account must not throw away what is in the form.
  if (page.classList.contains('cup-setup')) return;
  leavePage();
  document.title = 'New tournament';
  page.className = 'page cup-setup';
  page.replaceChildren(tournamentForm({
    tracks, player: savedNames()[0]!, hasAccount: account.me !== null, onClose: goHome,
    onCreate: (message) => {
      if (!account.me) localStorage.setItem(NAMES_KEY, JSON.stringify([message.player, ...savedNames().slice(1)]));
      connection.send(message);
    },
  }));
}

function showTournament(view: TournamentView): void {
  account.hideInvites((code) => code === view.code);
  tournament = view;
  race = null;
  raceState = null;
  board = null;
  editor = null;
  document.title = view.name;
  const isIn = view.entrants.some((e) => e.yours);
  if (isIn || view.status !== 'lobby') joinForm = null;
  else keepJoinForm(view.code, 1, 'Join this tournament');
  const send = (message: ClientMessage): void => void connection.send(message);
  page.className = 'page cup';
  page.replaceChildren(...tournamentPage(view, {
    send, goHome, joinForm: joinForm?.element ?? null, aiPicker, link: linkToJoin,
    invites: inviteFriends(view.entrants),
  }));
}

// ---------- Track editor

function openEditor(id: string): void {
  history.pushState(null, '', EDITOR + id);
  showEditor();
}

function showEditor(): void {
  // Coming back online must not throw away what is on the paper.
  if (editor?.paper.isConnected) return;
  const id = location.hash.slice(EDITOR.length);
  const track = tracks.find((t) => t.yours && t.track.id === id)?.track ?? null;
  if (id !== 'new' && !track) return goHome();
  race = null;
  raceState = null;
  board = null;
  document.title = 'Draw a track';
  editor = new Editor(track, {
    onSave: (id, draft) => {
      if (!connection.send({ type: 'saveTrack', id, draft })) showNotice('The server is out of reach. Your drawing is kept on this device.');
    },
    onClose: goHome,
  });
  page.className = 'page race';
  page.replaceChildren(editor.paper, editor.tools);
}

// ---------- Lobby

let aiLevel: AiLevel = 'medium';

const WATCH_NAMES: Record<WatchMode, string> = { everyone: 'Everyone on this server', friends: 'Friends of the players', nobody: 'Only the players' };

/** Kept while the lobby redraws, so an update from the server does not wipe a half-typed name. */
let joinForm: { code: string; room: number; name: string | undefined; element: HTMLElement } | null = null;

/** Makes a new form to join only when the old one no longer fits. */
function keepJoinForm(code: string, room: number, title: string): void {
  if (joinForm?.code === code && joinForm.room === room && joinForm.name === account.me?.name) return;
  const names = nameFields(savedNames().slice(0, 1), room);
  const form = el('form', {}, el('h3', { textContent: title }), names.element, el('button', { type: 'submit', className: 'primary', textContent: 'Join' }));
  form.onsubmit = (event) => {
    event.preventDefault();
    connection.send({ type: 'join', code, names: names.read() });
  };
  joinForm = { code, room, name: account.me?.name, element: form };
}

function aiPicker(): HTMLElement {
  const level = el('select', { ariaLabel: 'AI strength' }, ...AI_LEVELS.map((l) => el('option', { value: l, textContent: l[0]!.toUpperCase() + l.slice(1), selected: l === aiLevel })));
  level.onchange = () => (aiLevel = AI_LEVELS.find((l) => l === level.value) ?? aiLevel);
  const add = el('button', { type: 'button', textContent: 'Add AI opponent' });
  add.onclick = () => connection.send({ type: 'addAi', level: aiLevel });
  return el('div', { className: 'field' }, level, add);
}

function linkToJoin(): (HTMLElement | false)[] {
  const link = el('input', { value: location.href, readOnly: true, id: 'link' });
  link.onclick = () => link.select();
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  return [
    el('div', { className: 'field' }, el('label', { htmlFor: 'link', textContent: 'Link to join' }), link),
    local && el('p', { className: 'hint', textContent: 'This link only works on this machine. For other devices, open the game with the network address of the server instead of localhost.' }),
  ];
}

function showLobby(view: RaceView): void {
  account.hideInvites((code) => code === view.code);
  raceState = null;
  board = null;
  document.title = `Race ${view.code}`;
  const joined = view.seats.some((s) => s.yours);
  const room = Math.min(MAX_PLAYERS, view.track.starts.length) - view.seats.length;

  const actions: HTMLElement[] = [];
  if (joined || room === 0) joinForm = null;
  else keepJoinForm(view.code, room, 'Join this race');
  if (joinForm) actions.push(joinForm.element);
  if (joined && room > 0) actions.push(...inviteFriends(view.seats));
  if (view.youHost && room > 0) actions.push(aiPicker());
  if (view.youHost) {
    const watch = el('select', { id: 'watch' }, ...Object.entries(WATCH_NAMES).map(([value, textContent]) => el('option', { value, textContent, selected: value === view.watch })));
    watch.onchange = () => connection.send({ type: 'setWatch', watch: watch.value as WatchMode });
    actions.push(el('div', { className: 'field' }, el('label', { htmlFor: 'watch', textContent: 'Who can watch' }), watch));
    const start = el('button', { type: 'button', className: 'primary', textContent: 'Start race', disabled: view.seats.length < MIN_PLAYERS });
    start.onclick = () => connection.send({ type: 'start' });
    actions.push(start);
    if (view.seats.length < MIN_PLAYERS) actions.push(el('p', { className: 'hint', textContent: 'Add an AI opponent or wait for another player to start.' }));
  } else if (joined) {
    actions.push(el('p', { className: 'hint', textContent: `Waiting for ${view.seats.find((s) => !s.ai)!.name} to start the race. Who can watch: ${WATCH_NAMES[view.watch].toLowerCase()}.` }));
  }
  const back = el('button', { type: 'button', className: 'quiet', textContent: joined ? 'Leave race' : 'Back' });
  back.onclick = () => (joined ? connection.send({ type: 'leave' }) : goHome());
  actions.push(back);

  page.className = 'page lobby';
  page.replaceChildren(
    el('section', { className: 'panel' },
      el('h1', { textContent: `Race ${view.code}` }),
      el('p', { textContent: `${view.track.name}, ${plural(view.laps, 'lap')}` }),
      el('p', { textContent: view.time === 'none' ? 'No time limit' : `${timeName(view.time)}: ${timeDetail(view.time)}` }),
      el('p', { textContent: zonesText(zoneKindsOf([view.track])) }),
      view.time !== 'none' && el('p', { textContent: view.rated ? `Rated: the result changes your ${timeName(view.time)} rating.` : (view.unratedReason ?? 'Not rated') }),
      el('div', { className: 'seats' }, ...view.seats.map((s, i) => seatLabel(view, i, s.rating && el('span', { className: 'stat' }, el('b', { textContent: ratingText(s.rating) })), el('span', { className: 'hint', textContent: s.ai ? 'computer' : s.yours ? 'this screen' : s.connected ? 'ready' : 'disconnected' }), ...removeButton(view, i), ...colorPicker(view, i)))),
      ...linkToJoin(),
      ...actions),
    drawTrack(view.track));
}

function colorPicker(view: RaceView, seat: number): HTMLElement[] {
  const { yours, color, name } = view.seats[seat]!;
  if (!yours) return [];
  return [el('div', { className: 'colors', role: 'group', ariaLabel: `Car color for ${name}` }, ...CAR_COLORS.map((c) => {
    const holder = view.seats.find((s, i) => i !== seat && s.color === c && !s.ai);
    const button = el('button', { type: 'button', className: 'color', style: penStyle(c), disabled: holder !== undefined, title: holder ? `${c}, taken by ${holder.name}` : c, ariaLabel: c });
    button.setAttribute('aria-pressed', String(c === color));
    button.onclick = () => connection.send({ type: 'setColor', seat, color: c });
    return button;
  }))];
}

function inviteFriends(players: readonly { readonly name: string; readonly account: boolean }[]): HTMLElement[] {
  const { me } = account;
  const friends = (me?.friends ?? []).filter((f) => !players.some((p) => p.account && p.name === f.name));
  if (!me || friends.length === 0) return [];
  // Those who can come right now are first.
  const order = [...friends.filter((f) => f.online), ...friends.filter((f) => !f.online)];
  return [el('h3', { textContent: 'Invite friends' }), el('div', { className: 'names' }, ...order.map((f) => {
    const invite = me.invited.find((i) => i.name === f.name);
    const button = el('button', { type: 'button', textContent: invite?.declined ? 'Declined' : invite ? 'Invited' : 'Invite', disabled: invite !== undefined });
    button.onclick = () => connection.send({ type: 'invite', name: f.name });
    return el('div', { className: 'person' }, el('div', { className: f.online ? 'online' : '' }, el('strong', { textContent: f.name }), ' ', el('span', { className: 'hint', textContent: friendStatus(f) })), button);
  }))];
}

function removeButton(view: RaceView, seat: number): HTMLElement[] {
  if (!view.youHost || !view.seats[seat]!.ai) return [];
  const button = el('button', { type: 'button', className: 'quiet remove', textContent: 'Remove', ariaLabel: `Remove ${view.seats[seat]!.name}` });
  button.onclick = () => connection.send({ type: 'removeAi', seat });
  return [button];
}

function seatLabel(view: RaceView, i: number, ...details: (Node | null)[]): HTMLElement {
  return el('div', { className: 'seat' },
    el('span', { className: 'pen', style: penStyle(view.seats[i]!.color), textContent: String(i + 1) }),
    el('strong', { textContent: view.seats[i]!.name }),
    ...details);
}

// ---------- Race

function describe(view: RaceView, event: RaceEvent): string {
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

function headline(view: RaceView, state: RaceState): { title: string; detail: string } {
  if (view.waiting !== null) {
    const missing = view.seats.filter((s) => !s.connected && !s.out).map((s) => s.name);
    return { title: missing.length > 0 ? `Waiting for ${missing.join(' and ')}` : 'Waiting for the others', detail: 'The race starts as soon as everyone is here.' };
  }
  if (isOver(state) && view.solo) return soloResult(view, state);
  if (isOver(state)) {
    const names = state.winners.map((i) => view.seats[i]!.name);
    if (view.walkover) return { title: `${names[0]} wins`, detail: 'Everyone else is out of the race.' };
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
    const away = seat.connected ? '' : ' They are disconnected right now.';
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

/**
 * The car this device can plan a move for while it waits, or null. People who share a screen
 * cannot plan ahead: the others would see it, and the next click belongs to somebody else.
 */
function plannerOf(view: RaceView, state: RaceState): number | null {
  const mine = view.seats.flatMap((s, i) => (s.yours ? [i] : []));
  return mine.length === 1 && view.waiting === null && !view.seats[mine[0]!]!.out && movesLater(state, mine[0]!) ? mine[0]! : null;
}

/** The car that a pick on this device steers now: the one that is up, or the one that plans ahead. */
const moverOf = (view: RaceView, state: RaceState): number | null =>
  !isOver(state) && view.waiting === null && view.seats[state.current]!.yours ? state.current : plannerOf(view, state);

/** The second click of a double click must not plan or cancel anything. */
const DOUBLE_CLICK = 250;
let lastPick = 0;

function pick(accel: Accel): void {
  if (waiting || !race || !raceState) return;
  const mover = moverOf(race, raceState);
  if (mover === null) return;
  const now = performance.now();
  if (mover === raceState.current) {
    waiting = connection.send({ type: 'move', turn: race.moves.length, accel });
  } else if (now - lastPick > DOUBLE_CLICK) {
    const { premove } = race.seats[mover]!;
    const cancel = premove !== null && premove.x === accel.x && premove.y === accel.y;
    connection.send({ type: 'premove', step: raceState.cars[mover]!.path.length, accel: cancel ? null : accel });
  }
  lastPick = now;
}

const ARROWS = ['↖', '↑', '↗', '←', '•', '→', '↙', '↓', '↘'];
const PUSHES = ['up and left', 'up', 'up and right', 'left', 'keep speed', 'right', 'down and left', 'down', 'down and right'];

/**
 * The choices as buttons, up to nine. The points on the board are too small for
 * fingers on a phone, and at high speed they can lie beyond the edge of the paper.
 */
function movePad(view: RaceView, state: RaceState, mover: number | null): HTMLElement {
  const options = mover === null ? [] : moveOptions(state, mover);
  const later = mover !== state.current;
  const premove = mover === null ? null : view.seats[mover]!.premove;
  return el('div', { className: 'pad', role: 'group', ariaLabel: 'Change your speed' }, ...ARROWS.map((arrow, i) => {
    const option = options.find((o) => ACCELS.indexOf(o.accel) === i);
    const note = option?.kind === 'crash' ? ', hits a wall' : option?.kind === 'blocked' ? ', blocked by a car' : '';
    const chosen = option !== undefined && premove !== null && premove.x === option.accel.x && premove.y === option.accel.y;
    const button = el('button', { type: 'button', textContent: arrow, className: `${option?.kind ?? ''}${later ? ' later' : ''}`, disabled: !option || (option.kind === 'blocked' && !later), ariaLabel: PUSHES[i]! + note, title: PUSHES[i]! + note });
    if (later) button.setAttribute('aria-pressed', String(chosen));
    if (option) button.onclick = () => pick(option.accel);
    return button;
  }));
}

/** The blank keeps its line, so the board never moves under a player when somebody comes to watch. */
const watcherText = (watchers: number): string => (watchers === 0 ? '\u00a0' : `${watchers} watching`);

/** Changes only the number, so that spectators who come and go never disturb a player who is about to move. */
function updateWatchers(code: string, watchers: number): void {
  if (race?.code !== code) return;
  race = { ...race, watchers };
  const shown = page.querySelector('.watchers');
  if (shown) shown.textContent = watcherText(watchers);
}

function ghostCard(view: RaceView, car: Car, place: number, progress: number): HTMLElement {
  const name = `${view.ghost!.name}, best run`;
  const percent = Math.floor(progress * 100);
  const status = car.finishedPast !== null ? 'Finished' : car.missing > 0 ? `Misses ${plural(car.missing, 'turn')}` : `Lap ${Math.min(Math.max(car.laps + 1, 1), view.laps)} of ${view.laps}`;
  const stat = (label: string, value: number | string, className = 'stat later'): HTMLElement => el('span', { className }, `${label} `, el('b', { textContent: String(value) }));
  return el('li', { className: 'car-card is-ghost', style: penStyle(GHOST_COLOR) },
    el('div', { className: 'car-name' },
      el('span', { className: 'place', textContent: `${place}.` }),
      el('span', { className: 'pen', textContent: '★' }),
      el('strong', { textContent: name, title: name })),
    el('div', { className: 'car-stats' },
      el('span', { className: 'hint', textContent: status }),
      stat('Speed', speedOf(car.vel), 'stat'), stat('Turns', car.turns), stat('Done', `${percent}%`)),
    el('div', { className: 'progress', ariaHidden: 'true' }, el('div', { style: `width:${percent}%` })));
}

/** The bar above the board: the race itself, then every car in the order they are running. */
function raceInfo(view: RaceView, state: RaceState, standings: Standings, ghost: Car | null): HTMLElement {
  const cars = ghost ? [...state.cars, ghost] : state.cars;
  const cards = standings.of({ ...state, cars }).map(({ player, place, progress }) => {
    if (!view.seats[player]) return ghostCard(view, ghost!, place, progress);
    const car = state.cars[player]!;
    const seat = view.seats[player]!;
    const lap = Math.min(Math.max(car.laps + 1, 1), view.laps);
    const status = seat.out ? 'Out' : car.finishedPast !== null ? 'Finished' : car.missing > 0 ? `Misses ${plural(car.missing, 'turn')}` : `Lap ${lap} of ${view.laps}`;
    const percent = Math.floor(progress * 100);
    const stat = (label: string, value: string, className = 'stat'): HTMLElement => el('span', { className }, `${label} `, el('b', { textContent: value }));
    const active = isOver(state) ? state.winners.includes(player) : player === state.current;
    return el('li', { className: active ? 'car-card active' : 'car-card', style: penStyle(seat.color) },
      el('div', { className: 'car-name' },
        el('span', { className: 'place', textContent: `${place}.` }),
        el('span', { className: 'pen', textContent: String(player + 1) }),
        el('strong', { textContent: seat.name, title: seat.name }),
        clocks.face(view, player, state.current)),
      el('div', { className: 'car-stats' },
        el('span', { className: 'hint', textContent: seat.connected ? status : `${status}, disconnected` }),
        stat('Speed', String(speedOf(car.vel))), stat('Turns', String(car.turns), 'stat later'), stat('Done', `${percent}%`, 'stat later'), !view.solo && stat('Wins', String(seat.wins), 'stat later'),
        seat.rating && stat('Rating', ratingText(seat.rating) + (seat.ratingChange === null ? '' : ` (${changeText(seat.ratingChange)})`), 'stat later')),
      el('div', { className: 'progress', ariaHidden: 'true' }, el('div', { style: `width:${percent}%` })));
  });
  return el('header', { className: isOver(state) ? 'info over' : 'info' },
    el('div', { className: 'race-facts' },
      el('strong', { textContent: view.track.name }),
      el('span', { className: 'hint', textContent: view.tournament ? `${view.tournament.name}, round ${view.tournament.round}` : `Race ${view.raceNumber}, round ${state.round}` }),
      el('span', { className: 'hint', textContent: `${plural(view.laps, 'lap')}, ${view.time === 'none' ? '' : `${timeName(view.time)}, `}${view.rated ? 'rated, ' : ''}code ${view.code}` }),
      el('span', { className: 'hint watchers', textContent: watcherText(view.watchers) })),
    el('ol', { className: 'cars' }, ...cards));
}

/** The car this device moves now or next, or null for somebody who only watches. */
function carToFollow(view: RaceView, state: RaceState): number | null {
  if (isOver(state)) return null;
  const order = view.seats.map((_, i) => (state.current + i) % view.seats.length);
  return order.find((i) => view.seats[i]!.yours && state.cars[i]!.finishedPast === null) ?? null;
}

function showRace(view: RaceView): void {
  const played = replay({ track: view.track, laps: view.laps, players: view.seats.length, firstStart: view.firstStart }, view.moves);
  const state = view.walkover ? { ...played, winners: view.walkover } : played;
  const ghost = ghostNow(view, state);
  raceState = state;
  if (board?.code !== view.code) board = { code: view.code, board: new Board(view.track), standings: new Standings(view.track) };
  // Nobody wants the board to jump in the middle of a race. The number in the header still tells about invites.
  account.hideInvites(() => !isOver(state));
  const myTurn = !isOver(state) && view.waiting === null && view.seats[state.current]!.yours;
  const colors = view.seats.map((s) => s.color);
  const mover = moverOf(view, state);
  board.board.render(state, { colors, mover, planned: mover === null ? null : view.seats[mover]!.premove, onPick: pick, ghost, follow: carToFollow(view, state) });
  clocks.reset();

  const { title, detail } = headline(view, state);
  document.title = myTurn ? `Your turn: ${view.seats[state.current]!.name}` : `Race ${view.code}`;

  const undoButton = (textContent: string): HTMLButtonElement => {
    const button = el('button', { type: 'button', textContent, disabled: !view.canUndo });
    button.onclick = () => connection.send({ type: 'undo', turn: view.moves.length });
    return button;
  };
  const rematchButton = (): HTMLButtonElement => {
    const button = el('button', { type: 'button', className: 'primary', textContent: view.solo ? 'Race again' : 'Rematch' });
    button.onclick = () => connection.send({ type: 'rematch' });
    return button;
  };
  const canRematch = isOver(state) && view.youHost;
  const homeButton = (): HTMLButtonElement => {
    const cup = view.tournament;
    const button = el('button', { type: 'button', className: cup && isOver(state) ? 'primary' : 'quiet', textContent: cup ? 'Tournament' : 'All races' });
    button.onclick = () => (cup ? connection.send({ type: 'open', code: cup.code }) : goHome());
    return button;
  };

  const color = colors[isOver(state) ? state.winners[0]! : state.current]!;
  const expired = isOver(state) ? [] : (view.clock?.expired ?? []);
  const paused = view.clock !== null && !view.clock.running && view.waiting === null && !isOver(state) && !view.seats[state.current]!.ai;
  const watching = !view.seats.some((s) => s.yours);
  // A phone hides the arrows, the hint and this row, and shows the buttons that do something now next to the headline.
  const phoneButtons = [canRematch && rematchButton(), view.canUndo && undoButton('Undo')].filter((b) => b !== false);
  const side = el('aside', { className: 'side' },
    el('div', { className: 'headline', style: penStyle(color) },
      board.board.map,
      el('div', { className: 'headline-text', role: 'status' }, el('h1', { textContent: title }), el('p', { textContent: detail })),
      !isOver(state) && view.waiting === null && clocks.face(view, state.current, state.current),
      el('div', { className: 'phone-buttons' }, ...(phoneButtons.length > 0 ? phoneButtons : [homeButton()]))),
    !watching && !isOver(state) && movePad(view, state, mover),
    el('div', { className: 'log' }, el('p', { className: 'phone-detail', textContent: detail }), 
      view.waiting !== null && countdown(view.waiting, (time) => `Missing players have ${time} left.`),
      ...view.seats.filter((s) => s.out).map((s) => el('p', { textContent: `${s.name} is out of the race.` })),
      ...expired.map((i) => el('p', { textContent: `${view.seats[i]!.name} ran out of time, so the car moved by itself.` })),
      paused && el('p', { textContent: 'The clock is paused until somebody moves.' }),
      ...newBests(view).map((textContent) => el('p', { textContent })),
      ...state.events.map((e) => el('p', { textContent: describe(view, e) }))),
    el('div', { className: 'buttons' }, canRematch && rematchButton(), !watching && !view.clock && undoButton('Undo last move'), homeButton()),
    el('p', { className: 'hint', textContent: watching ? `You are watching race ${view.code}. Scroll on the board to zoom and drag to move it.` : 'Pick a point on the board, use the arrows, or press 1 to 9 as on a number pad. Arrows change your speed: the dot keeps it as it is. Scroll on the board to zoom, drag to move it, or click the small map to go to your car and back.' }));

  page.className = 'page race live';
  const info = raceInfo(view, state, board.standings, ghost);
  if (board.board.element.isConnected) {
    page.querySelector('.info')!.replaceWith(info);
    page.querySelector('.side')!.replaceWith(side);
  } else page.replaceChildren(info, board.board.element, side);
}

window.addEventListener('keydown', (event) => {
  // Keys pressed in the settings menu are not moves, and neither are those pressed while a window is open.
  if (document.querySelector('dialog[open]') || (event.target instanceof Element && event.target.closest('[popover]'))) return;
  if (editor?.paper.isConnected) {
    const typing = event.target instanceof HTMLInputElement;
    if (!typing && (event.ctrlKey || event.metaKey) && event.key === 'z') {
      event.preventDefault();
      editor.undo();
    }
    return;
  }
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || !raceState || isOver(raceState)) return;
  if (!race || !/^[1-9]$/.test(event.key)) return;
  const mover = moverOf(race, raceState);
  if (mover === null) return;
  const key = Number(event.key) - 1;
  const accel = { x: (key % 3) - 1, y: 1 - Math.floor(key / 3) };
  const option = moveOptions(raceState, mover).find((o) => o.accel.x === accel.x && o.accel.y === accel.y);
  if (option && (option.kind !== 'blocked' || mover !== raceState.current)) pick(accel);
});
