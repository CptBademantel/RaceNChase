import { MAX_NAME_LENGTH, type ClientMessage, type EntrantView, type HeatView, type TournamentSummary, type TournamentView, type TrackView } from '../shared/protocol.ts';
import { MAX_LAPS } from '../shared/rules/race.ts';
import { TIME_MODES, type TimeMode } from '../shared/rules/time.ts';
import {
  cupOf, duelWinner, knockoutRounds, MAX_ENTRANTS, MAX_ROUNDS, MAX_TOURNAMENT_NAME, MIN_ENTRANTS, pointsFor, tableOf, WAIT_MINUTES, type TournamentFormat,
} from '../shared/rules/tournament.ts';
import { withZones, type Track } from '../shared/rules/track.ts';
import { aiLabel } from './ai.ts';
import { drawTrack, penStyle } from './board.ts';
import { ageOf, countdown, timeChoices, timeDetail, timeName } from './clock.ts';
import { el, plural, sureButton } from './dom.ts';
import { chooseZones } from './settings.ts';
import { savedZoneKinds, zoneChoices, zonesText } from './zones.ts';

const FORMATS: readonly { readonly format: TournamentFormat; readonly name: string; readonly detail: string }[] = [
  { format: 'championship', name: 'Championship', detail: 'Everyone races in every round and collects points' },
  { format: 'knockout', name: 'Knockout', detail: 'Duels, and only the winner goes on' },
];
const formatName = (format: TournamentFormat): string => FORMATS.find((f) => f.format === format)!.name;

function button(textContent: string, onclick: () => void, className = ''): HTMLButtonElement {
  const result = el('button', { type: 'button', textContent, className });
  result.onclick = onclick;
  return result;
}

// ---------- The list on the home page

export function tournamentRows(tournaments: readonly TournamentSummary[], open: (code: string) => void): HTMLElement[] {
  if (tournaments.length === 0) return [el('p', { className: 'hint', textContent: 'No tournaments yet.' })];
  return tournaments.map((t) => {
    const canJoin = t.status === 'lobby' && !t.yours && !t.full;
    const label = t.status === 'over' ? 'Result' : t.yours ? 'Continue' : canJoin ? 'Join' : 'Watch';
    return el('div', { className: 'race-row' },
      el('div', {},
        el('strong', { textContent: t.name }),
        el('span', { className: 'hint', textContent: `${formatName(t.format)}, ${plural(t.players, 'player')}, code ${t.code}` })),
      button(label, () => open(t.code), canJoin ? 'primary' : ''));
  });
}

// ---------- The form for a new tournament

export interface SetupOptions {
  readonly tracks: readonly TrackView[];
  readonly player: string;
  /** Whether the player is logged in, which fixes the name and allows rated races. */
  readonly hasAccount: boolean;
  readonly onCreate: (message: Extract<ClientMessage, { type: 'createTournament' }>) => void;
  readonly onClose: () => void;
}

export function tournamentForm({ tracks, player, hasAccount, onCreate, onClose }: SetupOptions): HTMLElement {
  let format: TournamentFormat = 'championship';
  let time: TimeMode = 'rapid';
  let zones = savedZoneKinds();
  /** In the order in which they are raced. */
  let chosen = tracks.slice(0, 3).map((t) => t.track.id);

  const name = el('input', { maxLength: MAX_TOURNAMENT_NAME, placeholder: cupOf(player), autocomplete: 'off' });
  const own = el('input', { value: player, maxLength: MAX_NAME_LENGTH, required: true, readOnly: hasAccount, autocomplete: 'off' });
  own.oninput = () => (name.placeholder = own.value.trim() ? cupOf(own.value.trim()) : '');
  const laps = el('select', { id: 'laps' }, ...Array.from({ length: MAX_LAPS }, (_, i) => el('option', { value: String(i + 1), textContent: String(i + 1) })));
  const rated = el('input', { type: 'checkbox', checked: true });
  const create = el('button', { type: 'submit', className: 'primary', textContent: 'Create tournament' });
  const trackHint = el('p', { className: 'hint' });
  const choices = el('div', { className: 'track-choices' });

  const refresh = (): void => {
    create.disabled = chosen.length === 0;
    trackHint.textContent = format === 'championship'
      ? `One round on each track, in the order you pick them: ${plural(chosen.length, 'round')}. At most ${MAX_ROUNDS}.`
      : 'Each round uses the next track, in the order you pick them. After the last one it starts over.';
    choices.querySelectorAll<HTMLElement>('.track-choice').forEach((choice) => {
      const place = chosen.indexOf(choice.dataset.track!);
      choice.querySelector('input')!.checked = place >= 0;
      choice.querySelector('.order')!.textContent = place >= 0 ? String(place + 1) : '';
    });
  };
  const thumbOf = (track: Track): SVGElement => {
    const thumb = drawTrack(withZones(track, zones));
    thumb.classList.add('thumb');
    thumb.ariaHidden = 'true';
    return thumb;
  };
  choices.append(...tracks.map(({ track }) => {
    const input = el('input', { type: 'checkbox' });
    input.onchange = () => {
      chosen = chosen.includes(track.id) ? chosen.filter((id) => id !== track.id) : [...chosen, track.id].slice(0, MAX_ROUNDS);
      refresh();
    };
    const choice = el('label', { className: 'track-choice' }, input, thumbOf(track), el('span', { textContent: track.name }), el('b', { className: 'order' }));
    choice.dataset.track = track.id;
    return choice;
  }));

  const formats = el('div', { className: 'choices' }, ...FORMATS.map((f) => {
    const input = el('input', { type: 'radio', name: 'format', checked: f.format === format });
    input.onchange = () => {
      format = f.format;
      refresh();
    };
    return el('label', { className: 'choice' }, input, el('span', {}, el('b', { textContent: f.name }), el('span', { className: 'hint', textContent: f.detail })));
  }));

  const form = el('form', { className: 'panel' },
    el('h1', { textContent: 'New tournament' }),
    el('label', { className: 'stacked' }, 'Name', name),
    el('fieldset', {}, el('legend', { textContent: 'Format' }), formats),
    el('fieldset', {}, el('legend', { textContent: 'Tracks' }), choices, trackHint),
    el('div', { className: 'field' }, el('label', { htmlFor: 'laps', textContent: 'Laps' }), laps),
    el('fieldset', {},
      el('legend', { textContent: 'Zones on the tracks' }),
      zoneChoices(zones, (kinds) => {
        zones = kinds;
        chooseZones(kinds);
        tracks.forEach(({ track }) => choices.querySelector(`[data-track="${track.id}"] .thumb`)!.replaceWith(thumbOf(track)));
      }),
      el('p', { className: 'hint', textContent: 'They count in every race of the tournament. Switch off the ones you do not want.' })),
    el('fieldset', {},
      el('legend', { textContent: 'Time' }),
      timeChoices(TIME_MODES.filter((mode) => mode !== 'none'), time, (mode) => (time = mode)),
      el('p', { className: 'hint', textContent: 'Tournaments always have a time limit, so nobody can hold them up.' }),
      hasAccount && el('label', { className: 'check' }, rated, 'Rated'),
      hasAccount && el('p', { className: 'hint', textContent: 'Counts for races in which everyone has an account.' })),
    el('label', { className: 'stacked' }, 'Your name', own),
    el('p', { className: 'hint', textContent: `Up to ${MAX_ENTRANTS} players, each on their own device. You can add AI cars next.` }),
    el('div', { className: 'buttons' }, create, button('Back', onClose, 'quiet')));
  form.onsubmit = (event) => {
    event.preventDefault();
    onCreate({ type: 'createTournament', name: name.value, format, trackIds: chosen, laps: Number(laps.value), time, zones, rated: hasAccount && rated.checked, player: own.value.trim() });
  };
  refresh();
  return form;
}

// ---------- The page of a tournament

export interface PageOptions {
  readonly send: (message: ClientMessage) => void;
  readonly goHome: () => void;
  /** The button that tells the admins about a bad name, for those who may. */
  readonly report?: HTMLElement | false;
  /** The form to join, or nothing for somebody who is in already. */
  readonly joinForm: HTMLElement | null;
  /** Rows of friends to invite, and the control that adds AI cars. */
  readonly invites: readonly HTMLElement[];
  readonly aiPicker: () => HTMLElement;
  readonly link: () => readonly (HTMLElement | false)[];
}

const roundsOf = (t: TournamentView): number =>
  t.format === 'championship' ? t.trackNames.length : t.status === 'lobby' ? knockoutRounds(t.entrants.length) : knockoutRounds(t.rounds[0]!.length * 2);

const nameOf = (t: TournamentView, player: number | null): string => (player === null ? 'Nobody' : t.entrants[player]!.name);

const pen = (entrant: EntrantView): HTMLElement => el('span', { className: 'dot-pen', style: penStyle(entrant.color), ariaHidden: 'true' });

const isInHeat = (t: TournamentView, heat: HeatView): boolean => heat.cars.some((c) => c !== null && t.entrants[c]!.yours && !t.entrants[c]!.left);

/** What goes on now, in words, and the button for it. */
function nextStep(t: TournamentView, send: (message: ClientMessage) => void): HTMLElement {
  const round = t.rounds.length;
  const box = (title: string, ...rest: (HTMLElement | false)[]): HTMLElement => el('div', { className: 'next-step', role: 'status' }, el('h2', { textContent: title }), ...rest);
  const hint = (textContent: string): HTMLElement => el('p', { textContent });
  if (t.status === 'over') {
    const winners = tableOf(t.format, t.entrants.length, t.rounds).filter((row) => row.place === 1).map((row) => nameOf(t, row.player));
    if (t.format === 'knockout' && duelWinner(t.rounds.at(-1)![0]!) === null) return box('Nobody won', hint('Every player has left.'));
    return winners.length === 1 ? box(`${winners[0]} wins ${t.name}`) : box(`${winners.join(' and ')} share the win`, hint('Their points and wins are the same.'));
  }
  if (t.status === 'racing') {
    const open = t.rounds.at(-1)!.filter((h) => h.code !== null && !h.places);
    const own = open.find((h) => isInHeat(t, h));
    const clock = t.waiting !== null && countdown(t.waiting - ageOf(t), (time) => `Races start without missing players in ${time}.`);
    if (own) return box('Your race is ready', button('Go to your race', () => send({ type: 'open', code: own.code! }), 'primary'), clock);
    return box(`Round ${round} of ${roundsOf(t)} is on`, hint(`${plural(open.length, 'race')} still running.`), clock);
  }
  const next = `round ${round + 1} of ${roundsOf(t)}, on ${t.trackNames[round % t.trackNames.length]!}`;
  if (t.canStart) return box(`Round ${round} is done`, button(`Start ${next}`, () => send({ type: 'start' }), 'primary'), hint(`Players who are not here have ${WAIT_MINUTES} minutes to come.`));
  const host = t.entrants.find((e) => !e.ai && !e.left)!;
  return box(`Round ${round} is done`, hint(`${host.name} starts ${next}.`));
}

function playerStatus(t: TournamentView, e: EntrantView): string {
  if (e.left) return 'left';
  if (e.ai) return aiLabel(e.ai);
  if (e.yours) return 'you';
  return e.connected ? (t.status === 'lobby' ? 'ready' : '') : t.status === 'over' ? '' : 'offline';
}

/** Players in the lobby, and the table once it has started. */
function players(t: TournamentView, send: (message: ClientMessage) => void): HTMLElement {
  const isLobby = t.status === 'lobby';
  const rows = isLobby ? t.entrants.map((_, player) => ({ player, place: 0, points: 0, wins: 0 })) : tableOf(t.format, t.entrants.length, t.rounds);
  const withPoints = !isLobby && t.format === 'championship';
  const head = (textContent: string, className = ''): HTMLElement => el('th', { textContent, className });
  return el('table', { className: 'cup-table' },
    !isLobby && el('thead', {}, el('tr', {}, head('Place'), head('Player'), withPoints && head('Points', 'number'), head('Wins', 'number'), el('td'))),
    el('tbody', {}, ...rows.map(({ player, place, points, wins }) => {
      const e = t.entrants[player]!;
      const canRemove = t.youHost && !e.yours && !e.left && t.status !== 'over' && (isLobby || !e.ai);
      return el('tr', { className: e.left ? 'gone' : e.yours ? 'own' : '' },
        !isLobby && el('td', { className: 'place', textContent: `${place}.` }),
        el('td', {}, el('span', { className: 'cup-player' }, pen(e), el('strong', { textContent: e.name }), el('span', { className: 'hint', textContent: playerStatus(t, e) }))),
        withPoints && el('td', { className: 'number', textContent: String(points) }),
        !isLobby && el('td', { className: 'number', textContent: String(wins) }),
        el('td', { className: 'number' }, canRemove && sureButton('Remove', 'Really remove?', () => send({ type: 'removeEntrant', entrant: player }))));
    })));
}

function heatCard(t: TournamentView, heat: HeatView, isLast: boolean, send: (message: ClientMessage) => void): HTMLElement {
  const isKnockout = t.format === 'knockout';
  const isDone = heat.places !== null || heat.code === null;
  const winner = isKnockout && isDone ? duelWinner(heat) : null;
  const isDraw = heat.places !== null && heat.places.filter((p) => p === 1).length > 1;
  const order = heat.cars.map((car, i) => ({ car, place: heat.places?.[i] ?? null }));
  if (heat.places) order.sort((a, b) => (a.place ?? 9) - (b.place ?? 9));
  const result = (car: number | null, place: number | null): string => {
    if (!heat.places || car === null) return '';
    if (place === null) return 'out';
    return isKnockout ? '' : `${heat.cars.length === 1 ? 'free pass, ' : ''}+${pointsFor(place)}`;
  };
  const hasResult = heat.places?.some((p) => p !== null) === true;
  const label = isDone ? 'Result' : isInHeat(t, heat) ? 'Go' : 'Watch';
  return el('div', { className: isInHeat(t, heat) ? 'heat own' : 'heat' },
    ...order.map(({ car, place }) => el('div', { className: isKnockout && isDone && car !== winner ? 'heat-car lost' : place === 1 || (isKnockout && car !== null && car === winner) ? 'heat-car won' : 'heat-car' },
      car !== null && pen(t.entrants[car]!), el('span', { className: 'heat-name', textContent: car === null && !isLast ? 'Free pass' : nameOf(t, car) }), el('span', { className: 'hint', textContent: result(car, place) }))),
    isDraw && isKnockout && el('span', { className: 'hint', textContent: `A draw. ${nameOf(t, winner)} started second and goes on.` }),
    heat.code !== null && (!isDone || hasResult) && button(label, () => send({ type: 'open', code: heat.code! }), 'quiet'));
}

function rounds(t: TournamentView, send: (message: ClientMessage) => void): HTMLElement {
  const total = roundsOf(t);
  const isKnockout = t.format === 'knockout';
  const title = (r: number): string => (isKnockout && t.status !== 'lobby' && r === total - 1 ? 'Final' : isKnockout && t.status !== 'lobby' && r === total - 2 ? 'Semifinals' : `Round ${r + 1}`);
  return el('div', { className: isKnockout ? 'cup-rounds bracket' : 'cup-rounds', tabIndex: 0, role: 'group', ariaLabel: 'Rounds' }, ...Array.from({ length: total }, (_, r) => {
    const heats = t.rounds[r];
    // A tournament that ended early has rounds that never come.
    if (!heats && t.status === 'over') return null;
    const placeholders = isKnockout && t.status !== 'lobby' ? t.rounds[0]!.length / 2 ** r : 0;
    return el('section', { className: 'cup-round' },
      el('h3', { textContent: title(r) }),
      el('span', { className: 'hint', textContent: t.trackNames[r % t.trackNames.length]! }),
      el('div', { className: 'heats' }, ...(heats
        ? heats.map((heat) => heatCard(t, heat, r === total - 1, send))
        : Array.from({ length: placeholders }, () => el('div', { className: 'heat empty' }, el('div', { className: 'heat-car', textContent: '…' }), el('div', { className: 'heat-car', textContent: '…' }))))));
  }));
}

export function tournamentPage(t: TournamentView, { send, goHome, joinForm, invites, aiPicker, link, report = false }: PageOptions): HTMLElement[] {
  const isLobby = t.status === 'lobby';
  const own = t.entrants.findIndex((e) => e.yours && !e.left);
  const isIn = own >= 0;
  const isFull = t.entrants.length >= MAX_ENTRANTS;
  const lost = t.format === 'knockout' && t.rounds.some((round) => round.some((h) => h.places && h.cars.includes(own) && duelWinner(h) !== own));
  const facts = [formatName(t.format), plural(t.laps, 'lap'), `${timeName(t.time)} (${timeDetail(t.time)})`, zonesText(t.zones).toLowerCase(), ...(t.rated ? ['rated'] : [])].join(', ');
  const start = button('Start tournament', () => send({ type: 'start' }), 'primary');
  start.disabled = t.entrants.length < MIN_ENTRANTS;
  const leave = isLobby ? button('Leave tournament', () => send({ type: 'leave' }), 'quiet') : sureButton('Give up and leave', 'Really leave?', () => send({ type: 'leave' }));
  const main = el('section', { className: 'panel' },
    el('div', {}, el('h1', { textContent: t.name }), el('p', { className: 'hint', textContent: `${facts}, code ${t.code}` })),
    !isLobby && nextStep(t, send),
    players(t, send),
    ...(isLobby ? link() : []),
    isLobby && !isFull && joinForm,
    ...(isLobby && isIn && !isFull ? invites : []),
    isLobby && t.youHost && !isFull && aiPicker(),
    isLobby && t.youHost && start,
    isLobby && isIn && !t.youHost && el('p', { className: 'hint', textContent: `Waiting for ${t.entrants.find((e) => !e.ai)!.name} to start.` }),
    el('div', { className: 'buttons' }, button('Start page', goHome, 'quiet'), isIn && t.status !== 'over' && !lost && leave, report));
  return [main, el('section', { className: 'panel' }, el('h2', { textContent: t.format === 'knockout' ? 'Bracket' : 'Rounds' }), rounds(t, send))];
}
