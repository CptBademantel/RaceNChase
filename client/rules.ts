import { COME_BACK_MINUTES } from '../shared/rules/leaving.ts';
import { crashPenalty } from '../shared/rules/race.ts';
import { SETTLED_AFTER, START_RATING } from '../shared/rules/rating.ts';
import { steerIn } from '../shared/rules/steering.ts';
import type { Zone } from '../shared/rules/track.ts';
import { TIME_LIMITS, TIME_MODES } from '../shared/rules/time.ts';
import { penStyle } from './board.ts';
import { MAX_ENTRANTS, MISSED_TURNS_ALLOWED, POINTS, WAIT_MINUTES } from '../shared/rules/tournament.ts';
import { timeName } from './clock.ts';
import { el, svg } from './dom.ts';
import { gridPath } from './shapes.ts';
import { drawZones } from './zones.ts';

const EXAMPLE_SPEED = 5;

/** What the window shows, from top to bottom. A new part of the game only needs another section here. */
const SECTIONS: readonly { readonly title: string; readonly picture?: () => Element; readonly rules: readonly string[] }[] = [
  {
    title: 'Moving',
    picture: movePicture,
    rules: [
      'Your car repeats its last move every turn. You can change that move by one square across, up or down, or both.',
      'The nine points show where you can go. The one in the middle keeps your speed and direction.',
      'You can only gain or lose one square of speed per turn, so brake before the corner.',
      'Everyone starts on the line, standing still.',
    ],
  },
  {
    title: 'Crashing',
    rules: [
      'A move that crosses a wall is a crash. Touching a wall is fine.',
      `After a crash your car is back where it was and stands still. You miss half your crash speed in turns, rounded up: at speed ${EXAMPLE_SPEED} that is ${crashPenalty(EXAMPLE_SPEED)} turns.`,
    ],
  },
  {
    title: 'Oil, gravel and turbo',
    picture: zonePicture,
    rules: [
      'A zone only counts when your move ends in it, edge included. Then it changes your next move. You can drive through a zone without any effect.',
      'Oil: you slide. Your next move is exactly the same as your last one.',
      'Gravel: you have to brake. Every move must be at least one square slower than the last, until you crawl at speed 1.',
      'Turbo: your nine points move one square along the arrows, so you can gain two squares of speed that way.',
      'If a slide ends in a wall or another car, you crash. After a crash you can set off in any direction, even from oil.',
      'You choose which zones are on the track when you create a race.',
    ],
  },
  {
    title: 'Cars and upgrades',
    rules: [
      'In most races all cars drive the same. The host can also let cars drive differently: either everyone uses the car and upgrades from their garage, or everyone can take any.',
      'Every car has a strength and a weakness, and so does every upgrade. A car carries up to two upgrades. The garage tells what each one does.',
      'Upgrades are unlocked for good by racing, like cars. You can swap them before every race.',
      'Some cars can brake by two squares at high speed. The extra points show up on the board, and the key 0 picks the one in the direction in which you are faster.',
      'Such races are never rated, and have best runs of their own. AI cars get a random car with two upgrades.',
    ],
  },
  {
    title: 'Other cars',
    rules: [
      'You cannot land on a point where another car is, or pass exactly through it. Everywhere else you can pass.',
      'Blocking others is allowed. If cars leave you no free point at all, you crash.',
    ],
  },
  {
    title: 'Winning',
    rules: [
      'You finish when your last lap ends on the finish line or beyond it.',
      'The round is then played out, so going first is no advantage.',
      'If several cars finish in that round, the one farthest past the line wins. Equally far is a draw, and counts as a win for each of them.',
      'Crossing the line backwards takes a lap away.',
      'You can give up at any time. Your car then rolls on by itself, and you are placed behind everyone else. The last one left in the race wins.',
      `If you leave a race, you have ${COME_BACK_MINUTES} minutes to come back. After that you are out, as if you had given up. When only AI cars are left, the race is cancelled and you lose.`,
    ],
  },
  {
    title: 'Best runs',
    rules: [
      'Every finish is a run. Your best one is saved for each track, number of laps and set of zones, whoever else was in the race. Without an account it is saved for your device.',
      'Fewer turns are better. With equal turns the run that ended farther past the line is.',
      'On the start page you can race alone against your own best run or that of a friend. Its ghost makes a move whenever you do, starts where you start, and is never in your way.',
      'Runs count with any time mode, and with moves taken back: the same moves always lead to the same place, so an undo gains no more than starting again.',
    ],
  },
  {
    title: 'Playing against the clock',
    picture: timeTable,
    rules: [
      'The clock never fills above its starting time.',
      'When your time runs out, your car keeps its speed for that turn, even into a wall. If another car or gravel rules that out, it takes the slowest safe move.',
      'AI cars have no clock, and moves cannot be undone.',
    ],
  },
  {
    title: 'Ratings',
    rules: [
      `Everyone with an account has one rating for each time mode. It starts at ${START_RATING}, and works like the Elo rating in chess: beating someone stronger gains more than beating someone weaker.`,
      'With three or four cars you win against everyone who ends up behind you and lose against everyone ahead. Cars that have not finished are ranked by how far they got.',
      'A race is rated when it has a time limit, the host has chosen "Rated", and every car belongs to an account on its own device. Races with guests or AI cars never count.',
      `The rating moves twice as fast in your first ${SETTLED_AFTER} rated races. Until then it has a question mark.`,
    ],
  },
  {
    title: 'Tournaments',
    rules: [
      `Up to ${MAX_ENTRANTS} players take part, each on their own device. The host can fill up with AI cars.`,
      `In a championship everyone races in every round. The places in a race earn ${POINTS.join(', ')} points. With more than four players, each round is split into several races, drawn so that you meet as many others as possible.`,
      'The most points win, then the most races won. Players who are still level share the place. From the second round on, the best placed car in a race starts last.',
      'In a knockout two cars race, and the winner goes on. The draw is random. If the players do not fill the bracket, some get a free pass in the first round. After a draw the car that started second goes on.',
      `A race starts when all its players are there, or after ${WAIT_MINUTES} minutes without those who are missing. They get no points, and lose a duel.`,
      `If you run out of time ${MISSED_TURNS_ALLOWED} turns in a row, you are out of that race and your car rolls on by itself. In a championship you can still race in the next round.`,
    ],
  },
  {
    title: 'Planning ahead',
    rules: [
      'While you wait, you can pick your next move. It is made as soon as your turn comes, and nobody else sees it. Pick it again to cancel.',
      'If another car is in the way by then, the plan is dropped and you choose as usual.',
      'This only works when you are the only player on your device.',
    ],
  },
  {
    title: 'Watching',
    rules: [
      'Running races are listed on the start page under "Watch live". A race code or link works too.',
      'Your friends list has a button to watch a friend who is racing.',
      'Before the start the host can limit a race to its players, or to them and their friends. Otherwise everyone can watch.',
      'Players see how many are watching. Planned moves stay hidden from spectators.',
    ],
  },
];

/** A car that went three across and one up, with the nine points it can go to next. */
function movePicture(): SVGSVGElement {
  const points = [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => svg('circle', { cx: 7 + x, cy: 1 + y, r: 0.26, class: 'dot' })));
  const picture = svg('svg', { viewBox: '-0.5 -0.5 10 4', class: 'move-picture', role: 'img', 'aria-label': 'A car moved three squares across and one up. Its nine next points lie around the same move again.' },
    svg('path', { d: gridPath(9, 3), class: 'grid' }),
    svg('line', { x1: 1, y1: 3, x2: 4, y2: 2, class: 'trail' }),
    svg('line', { x1: 4, y1: 2, x2: 7, y2: 1, class: 'planned' }),
    ...points,
    svg('circle', { cx: 1, cy: 3, r: 0.16, class: 'car-body' }),
    svg('circle', { cx: 4, cy: 2, r: 0.4, class: 'car-body' }));
  picture.setAttribute('style', penStyle('blue'));
  return picture;
}

/** The same move onto each kind of zone, with the points it can go to next. */
function zonePicture(): SVGSVGElement {
  const zones: readonly { readonly zone: Zone; readonly speed: number }[] = [
    { zone: { kind: 'oil', area: [{ x: 4, y: 1 }, { x: 6, y: 1 }, { x: 6, y: 3 }, { x: 4, y: 3 }] }, speed: 3 },
    { zone: { kind: 'gravel', area: [{ x: 4, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 7 }, { x: 4, y: 7 }] }, speed: 3 },
    { zone: { kind: 'turbo', area: [{ x: 4, y: 9 }, { x: 6, y: 9 }, { x: 6, y: 11 }, { x: 4, y: 11 }], push: { x: 1, y: 0 } }, speed: 3 },
  ];
  const picture = svg('svg', { viewBox: '-0.5 -0.5 12 13', class: 'move-picture', role: 'img', 'aria-label': 'The same move of three squares onto oil, gravel and a turbo. After oil there is one next point, after gravel three slower ones, and after a turbo nine that lie one square further.' },
    drawZones(zones.map(({ zone }) => zone)),
    svg('path', { d: gridPath(11, 12), class: 'grid' }),
    ...zones.flatMap(({ zone, speed }, i) => {
      const y = 2 + i * 4;
      return [
        svg('line', { x1: 2, y1: y, x2: 2 + speed, y2: y, class: 'trail' }),
        ...steerIn(zone, { x: speed, y: 0 }).map(({ vel }) => svg('circle', { cx: 2 + speed + vel.x, cy: y + vel.y, r: 0.26, class: 'dot' })),
        svg('circle', { cx: 2, cy: y, r: 0.16, class: 'car-body' }),
        svg('circle', { cx: 2 + speed, cy: y, r: 0.4, class: 'car-body' }),
      ];
    }));
  picture.setAttribute('style', penStyle('blue'));
  return picture;
}

function timeTable(): HTMLElement {
  const row = (tag: 'th' | 'td', ...cells: string[]): HTMLElement => el('tr', {}, ...cells.map((textContent) => el(tag, { textContent })));
  return el('table', {},
    el('thead', {}, row('th', 'Mode', 'Start', 'After every turn')),
    el('tbody', {}, ...TIME_MODES.map((mode) => {
      const limit = TIME_LIMITS[mode];
      return limit ? row('td', timeName(mode), `${limit.start} seconds`, `+${limit.perTurn} seconds`) : null;
    })));
}

/** The window with the rules. It opens on top of any page, and a race goes on behind it. */
export function rulesWindow(): HTMLDialogElement {
  const close = el('button', { type: 'button', textContent: 'Close' });
  const title = el('h1', { id: 'rules-title', textContent: 'Rules' });
  const text = el('div', { className: 'rules-text', tabIndex: 0 },
    ...SECTIONS.map(({ title, picture, rules }) => el('section', {},
      el('h2', { textContent: title }),
      picture?.() ?? null,
      el('ul', {}, ...rules.map((textContent) => el('li', { textContent }))))));
  const dialog = el('dialog', { className: 'rules' }, el('div', { className: 'rules-top' }, title, close), text);
  dialog.setAttribute('aria-labelledby', title.id);
  close.onclick = () => dialog.close();
  // The dialog has no padding of its own, so a click that hits it directly is a click beside the window.
  dialog.onclick = (event) => {
    if (event.target === dialog) dialog.close();
  };
  return dialog;
}
