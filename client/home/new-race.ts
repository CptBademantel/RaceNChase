import { MAX_LAPS, MAX_PLAYERS } from '../../shared/rules/race.ts';
import { TIME_MODES } from '../../shared/rules/time.ts';
import { account, send } from '../app.ts';
import { timeChoices, timeName } from '../clock.ts';
import { el } from '../dom.ts';
import { nameFields, savedNames } from '../names.ts';
import { chooseZones } from '../settings.ts';
import { zoneChoices } from '../zones.ts';
import { askForBestRuns, bestRunSection } from './best-runs.ts';
import { choice } from './choice.ts';
import { trackSection, updateTracks } from './tracks.ts';

function lapsSection(): HTMLElement {
  const laps = el('select', { id: 'laps' }, ...Array.from({ length: MAX_LAPS }, (_, i) => el('option', { value: String(i + 1), textContent: String(i + 1), selected: i + 1 === choice.laps })));
  laps.onchange = () => {
    choice.laps = Number(laps.value);
    askForBestRuns();
  };
  return el('div', { className: 'field' }, el('label', { htmlFor: 'laps', textContent: 'Laps' }), laps);
}

function zoneSection(): HTMLElement {
  return el('fieldset', {},
    el('legend', { textContent: 'Zones on the track' }),
    zoneChoices(choice.zones, (kinds) => {
      chooseZones(kinds);
      updateTracks();
    }),
    el('p', { className: 'hint', textContent: 'A zone only counts when your move ends in it. Switch off the ones you do not want.' }));
}

/** The time mode, and whether the race is rated, which needs a time limit. */
function timeSection(): HTMLElement {
  const rated = el('input', { type: 'checkbox', checked: choice.rated });
  rated.onchange = () => (choice.rated = rated.checked);
  const ratedHint = el('p', { className: 'hint' });
  const refreshRated = (): void => {
    rated.disabled = choice.time === 'none';
    ratedHint.textContent = !account.me ? 'Log in to play rated races.'
      : choice.time === 'none' ? 'Only races with a time limit can be rated.'
      : `Counts for your ${timeName(choice.time)} rating when everyone plays with an account on their own device.`;
  };
  refreshRated();
  return el('fieldset', {},
    el('legend', { textContent: 'Time' }),
    timeChoices(TIME_MODES, choice.time, (mode) => {
      choice.time = mode;
      refreshRated();
    }),
    el('p', { className: 'hint', textContent: 'When your time runs out, your car keeps its speed for that turn. The clock never fills above its starting time.' }),
    account.me && el('label', { className: 'check' }, rated, 'Rated'),
    ratedHint);
}

/** The form for a new race, from top to bottom. A new choice gets a section of its own. */
export function newRaceForm(): HTMLElement {
  const names = nameFields(savedNames(), MAX_PLAYERS);
  const form = el('form', { className: 'panel' },
    el('h1', { textContent: 'New race' }),
    trackSection(),
    lapsSection(),
    zoneSection(),
    timeSection(),
    el('fieldset', {},
      el('legend', { textContent: 'Players at this screen' }),
      names.element,
      el('p', { className: 'hint', textContent: 'After you create the race, you can add AI opponents, and others can join from their own device.' })),
    el('button', { type: 'submit', className: 'primary', textContent: 'Create race' }),
    bestRunSection(() => names.read()[0]!));
  form.onsubmit = (event) => {
    event.preventDefault();
    send({ type: 'create', trackId: choice.track, laps: choice.laps, time: choice.time, rated: choice.rated, zones: choice.zones, names: names.read() });
  };
  return form;
}
