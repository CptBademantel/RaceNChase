import { CAR_RULES, type CarRules } from '../../shared/upgrades.ts';
import { el } from '../dom.ts';
import { CAR_RULE_NAMES } from '../upgrades.ts';
import { askForBestRuns } from './best-runs.ts';
import { choice } from './choice.ts';

const DETAILS: Record<CarRules, string> = {
  same: 'The car is only a look',
  own: 'What each player has unlocked',
  all: 'Everyone can take any',
};

/** Whether cars drive differently in the new race. */
export function carSection(onChange: () => void): HTMLElement {
  return el('fieldset', {},
    el('legend', { textContent: 'Cars and upgrades' }),
    el('div', { className: 'choices' }, ...CAR_RULES.map((rules) => {
      const input = el('input', { type: 'radio', name: 'cars', value: rules, checked: rules === choice.cars });
      input.onchange = () => {
        choice.cars = rules;
        askForBestRuns();
        onChange();
      };
      return el('label', { className: 'choice' }, input, el('span', {}, el('b', { textContent: CAR_RULE_NAMES[rules] }), el('span', { className: 'hint', textContent: DETAILS[rules] })));
    })),
    el('p', { className: 'hint', textContent: 'With own cars or all cars, each car drives differently and carries up to two upgrades. The garage shows what they do. Guests have only the Classic, unless all cars are open.' }));
}
