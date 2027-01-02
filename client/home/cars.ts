import { account } from '../app.ts';
import { carChoices } from '../race-choices.ts';
import { askForBestRuns } from './best-runs.ts';
import { choice } from './choice.ts';

/** Whether cars drive differently in the new race. */
export function carSection(onChange: () => void): HTMLElement {
  // These choices are only for accounts, and somebody may just have logged out.
  if (!account.me) choice.cars = 'same';
  return carChoices(choice.cars, (cars) => {
    choice.cars = cars;
    askForBestRuns();
    onChange();
  });
}
