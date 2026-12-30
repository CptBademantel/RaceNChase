import { expect, test, type Browser, type Page } from '@playwright/test';
import { drive, visit } from './player.ts';

const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const result = (page: Page) => page.getByRole('dialog');

/** Ana, Ben and somebody who watches, at a race of two that is running. */
async function threeAtARace(browser: Browser): Promise<Page[]> {
  const ana = await visit(browser);
  await ana.getByRole('button', { name: 'Remove' }).last().click();
  await ana.getByLabel('Name 1').fill('Ana');
  await press(ana, 'Create race');
  const { hash } = new URL(await ana.getByLabel('Link to join').inputValue());
  const ben = await visit(browser, undefined, hash);
  await ben.getByLabel('Name 1').fill('Ben');
  await press(ben, 'Join');
  await press(ana, 'Start race');
  const eve = await visit(browser, undefined, hash);
  await expect(eve.locator('.live')).toBeVisible();
  return [ana, ben, eve];
}

async function giveUp(page: Page): Promise<void> {
  await press(page, 'Give up');
  await press(page, 'Really give up?');
}

test('after a race everyone chooses for themselves where to go', async ({ browser }) => {
  const [ana, ben, eve] = await threeAtARace(browser) as [Page, Page, Page];
  await drive(ana, '6');
  await giveUp(ben);
  for (const page of [ana, ben, eve]) await expect(result(page).getByRole('heading')).toHaveText('Ana wins');
  await expect(result(ben).getByRole('button')).toHaveText(['Lobby', 'Main screen', 'Look at the board']);
  await expect(result(eve).getByRole('button')).toHaveText(['Main screen', 'Look at the board']);

  // The others still see the result when the first one goes to the lobby.
  await result(ana).getByRole('button', { name: 'Lobby' }).click();
  await expect(ana.locator('.lobby .seat')).toHaveCount(2);
  await expect(result(eve).getByRole('button', { name: 'Lobby' })).toBeVisible();
  await expect(result(ben).getByRole('heading')).toHaveText('Ana wins');
  await press(ben, 'Look at the board');
  await expect(result(ben)).toHaveCount(0);
  await ben.locator('.side').getByRole('button', { name: 'Lobby' }).click();
  await expect(ben.locator('.lobby .seat')).toHaveCount(2);

  // From there the next race starts, and its result leads to the main screen.
  await press(ana, 'Start race');
  await expect(result(eve)).toHaveCount(0);
  await giveUp(ben);
  await result(ana).getByRole('button', { name: 'Lobby' }).click();
  await expect(ana.locator('.lobby .seat')).toHaveCount(2);
  await result(ben).getByRole('button', { name: 'Main screen' }).click();
  await expect(ben.getByRole('heading', { name: 'New race' })).toBeVisible();
  // Whoever goes home does not keep a place in the lobby.
  await expect(ana.locator('.lobby .seat')).toHaveCount(1);
});

test('the result goes away with a rematch', async ({ browser }) => {
  const [ana, ben] = await threeAtARace(browser) as [Page, Page, Page];
  await giveUp(ben);
  await expect(result(ben)).toBeVisible();
  await result(ana).getByRole('button', { name: 'Rematch' }).click();
  await expect(result(ben)).toHaveCount(0);
  await expect(ana.getByRole('heading', { name: 'Ana, your turn' })).toBeVisible();
});
