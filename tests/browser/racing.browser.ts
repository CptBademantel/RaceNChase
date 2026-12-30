import { expect, test } from '@playwright/test';
import { drive, visit } from './player.ts';

/** A clean lap of First Loop without zones, in 30 turns. */
const LAP = '339694511147477713398899966333';

test('two people race each other from their own devices', async ({ browser }) => {
  const ana = await visit(browser);
  await ana.getByRole('button', { name: 'Remove' }).last().click();
  await ana.getByLabel('Name 1').fill('Ana');
  await ana.getByRole('button', { name: 'Create race' }).click();
  const link = new URL(await ana.getByLabel('Link to join').inputValue());

  const ben = await visit(browser, undefined, link.hash);
  await ben.getByLabel('Name 1').fill('Ben');
  await ben.getByRole('button', { name: 'Join', exact: true }).click();
  await ana.getByRole('button', { name: 'Start race' }).click();

  await drive(ana, '6');
  await expect(ana.getByRole('heading', { name: 'Ben is choosing' })).toBeVisible();
  // With the mouse this time, on one of the points around the car.
  await expect(ben.getByRole('heading', { name: 'Ben, your turn' })).toBeVisible();
  await ben.locator('.board .option').first().click();
  await expect(ana.getByRole('heading', { name: 'Ana, your turn' })).toBeVisible();

  await ben.getByRole('button', { name: 'Undo last move' }).click();
  await expect(ana.getByRole('heading', { name: 'Ben is choosing' })).toBeVisible();
  // Coming back later leads to the same place.
  await ben.reload();
  await expect(ben.getByRole('heading', { name: 'Ben, your turn' })).toBeVisible();
});

test('somebody drives alone to the finish and then against their own ghost', async ({ browser }) => {
  const page = await visit(browser);
  for (const zone of ['Oil', 'Gravel', 'Turbo']) await page.getByRole('checkbox', { name: zone }).uncheck({ force: true });
  await page.getByRole('radio', { name: 'First Loop' }).check({ force: true });
  await page.getByRole('button', { name: 'Drive alone' }).click();
  await drive(page, LAP);
  await expect(page.locator('.headline')).toContainText('30 turns');
  await page.getByRole('dialog').getByRole('button', { name: 'Race again' }).click();
  await expect(page.locator('.is-ghost')).toBeVisible();
  await drive(page, LAP[0]!);
});
