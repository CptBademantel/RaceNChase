import { MAX_LAPS } from '../shared/rules/race.ts';
import type { TimeMode } from '../shared/rules/time.ts';
import { CAR_RULES, type CarRules } from '../shared/upgrades.ts';
import { account } from './app.ts';
import { timeName } from './clock.ts';
import { el } from './dom.ts';
import { CAR_RULE_NAMES } from './upgrades.ts';

// The settings of a race that are on the start page and in the lobby. Those for zones and time are in zones.ts and clock.ts.

export function lapsChoice(chosen: number, onChoose: (laps: number) => void): HTMLElement {
  const laps = el('select', { id: 'laps' }, ...Array.from({ length: MAX_LAPS }, (_, i) => el('option', { value: String(i + 1), textContent: String(i + 1), selected: i + 1 === chosen })));
  laps.onchange = () => onChoose(Number(laps.value));
  return el('div', { className: 'field' }, el('label', { htmlFor: 'laps', textContent: 'Laps' }), laps);
}

const CAR_DETAILS: Record<CarRules, string> = {
  same: 'The car is only a look',
  own: 'What each player has unlocked',
  all: 'Everyone can take any',
};

/** Whether cars drive differently. That is only for accounts. */
export function carChoices(chosen: CarRules, onChoose: (cars: CarRules) => void): HTMLElement {
  return el('fieldset', {},
    el('legend', { textContent: 'Cars and upgrades' }),
    el('div', { className: 'choices' }, ...CAR_RULES.map((rules) => {
      const input = el('input', { type: 'radio', name: 'cars', value: rules, checked: rules === chosen, disabled: rules !== 'same' && !account.me });
      input.onchange = () => onChoose(rules);
      return el('label', { className: 'choice' }, input, el('span', {}, el('b', { textContent: CAR_RULE_NAMES[rules] }), el('span', { className: 'hint', textContent: CAR_DETAILS[rules] })));
    })),
    el('p', { className: 'hint', textContent: account.me
      ? 'With own cars or all cars, each car drives differently and carries up to two upgrades. The garage shows what they do. Guests always drive the Classic.'
      : 'Log in to race with cars that drive differently and carry upgrades.' }));
}

export const canBeRated = (time: TimeMode, cars: CarRules): boolean => account.me !== null && time !== 'none' && cars === 'same';

/** What to know about rated races with these settings. */
export const ratedText = (time: TimeMode, cars: CarRules): string =>
  !account.me ? 'Log in to play rated races.'
  : time === 'none' ? 'Only races with a time limit can be rated.'
  : cars !== 'same' ? 'Only races in which all cars drive the same can be rated.'
  : `Counts for your ${timeName(time)} rating when everyone plays with an account on their own device.`;
