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
  await expect(page.locator('.garage-panel')).toContainText('3 of 15');
});
