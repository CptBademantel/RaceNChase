import { expect, test } from '@playwright/test';
import { drive, visit } from './player.ts';
import { firstLoop } from '../../shared/tracks/index.ts';
import type { Point } from '../../shared/rules/geometry.ts';
import { solve } from '../solver.ts';

/** The quickest lap as keys on a number pad, where 7 is up and to the left. */
const LAP = solve(firstLoop, firstLoop.starts[0] as Point, 1).moves.map(({ x, y }) => String(5 + x - 3 * y)).join('');

test('a finished race unlocks a car, which then drives in the next one', async ({ browser }) => {
  const page = await visit(browser);
  await page.locator('.garage-panel').getByRole('button', { name: 'Open' }).click();
  const garage = page.locator('dialog.garage');
  await expect(garage.getByRole('radio', { name: 'Buggy' })).toBeDisabled();
  await garage.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Create an account instead' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Greta');
  await page.getByLabel('PIN, 6 digits').fill('739164');
  await page.getByLabel('Repeat the PIN').fill('739164');
  await page.getByRole('button', { name: 'Create account' }).click();
  // The start page is drawn again after that, so a click before it can miss.
  await expect(page.locator('.site-header .account-button')).toHaveText('Greta');
  await page.locator('dialog.account').getByRole('button', { name: 'Close' }).click();

  await page.getByRole('radio', { name: 'First Loop' }).check({ force: true });
  await page.getByRole('button', { name: 'Drive alone' }).click();
  await drive(page, LAP);
  const result = page.locator('dialog.result');
  await expect(result).toContainText('Greta unlocked: Buggy');
  await result.getByRole('button', { name: 'Open garage' }).click();
  await garage.getByRole('radio', { name: 'Buggy' }).check({ force: true });
  await expect(page.locator('.live > .board [data-car=buggy]')).toHaveCount(1);
  await garage.getByRole('button', { name: 'Close' }).click();
  await result.getByRole('button', { name: 'Main screen' }).click();
  await expect(page.locator('.garage-panel [data-car=buggy]')).toHaveCount(1);
  await expect(page.locator('.garage-panel')).toContainText('3 of 19');
});

test('when the host opens all cars, a guest can put one together and drive it', async ({ browser }) => {
  const page = await visit(browser);
  await page.getByRole('radio', { name: 'First Loop' }).check({ force: true });
  await page.getByRole('radio', { name: 'All cars' }).check({ force: true });
  await page.getByRole('button', { name: 'Create race' }).click();
  await page.getByRole('button', { name: 'Add AI opponent' }).click();
  await expect(page.locator('.seat .build')).toHaveCount(3);
  await expect(page.locator('.seat .build').first()).toHaveText('Classic');

  await page.getByRole('button', { name: 'Set up car' }).first().click();
  const window = page.locator('dialog.garage');
  await window.getByRole('radio', { name: 'Muscle car' }).check({ force: true });
  await expect(window.getByRole('checkbox', { name: 'Big engine' })).toBeDisabled();
  await window.getByRole('checkbox', { name: 'Sport brakes' }).check({ force: true });
  await window.getByRole('checkbox', { name: 'Roll cage' }).check({ force: true });
  await expect(window.getByRole('checkbox', { name: 'All-terrain tires' })).toBeDisabled();
  await window.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.seat .build').first()).toHaveText('Muscle car with Sport brakes and Roll cage');

  await page.getByRole('button', { name: 'Start race' }).click();
  await expect(page.locator('.live > .board [data-car=muscle]').first()).toBeVisible();
  await expect(page.locator('.car-card .build', { hasText: 'Muscle car with Sport brakes and Roll cage' })).toBeVisible();
  // It is too slow for that now, but the buttons are there.
  await expect(page.getByRole('group', { name: 'Brake by two' }).getByRole('button')).toHaveCount(4);
  await expect(page).toHaveTitle('Your turn: Player 1');
  await page.keyboard.press('6');
  await expect(page).toHaveTitle('Your turn: Player 2');
});
