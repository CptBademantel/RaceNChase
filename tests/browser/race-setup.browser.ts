import { expect, test, type Page } from '@playwright/test';
import { createAccount, visit } from './player.ts';

const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
/** The walls of the track on the screen. */
const walls = (page: Page) => page.locator('.page > .board .surface').getAttribute('d');

test('the host changes the track between two races', async ({ browser }) => {
  const ana = await visit(browser);
  await ana.getByRole('button', { name: 'Remove' }).last().click();
  await ana.getByLabel('Name 1').fill('Ana');
  await press(ana, 'Create race');
  const { hash } = new URL(await ana.getByLabel('Link to join').inputValue());
  const ben = await visit(browser, undefined, hash);
  await ben.getByLabel('Name 1').fill('Ben');
  await press(ben, 'Join');
  await expect(ben.getByText('Waiting for Ana')).toBeVisible();
  await expect(ben.getByRole('button', { name: 'Change settings' })).toHaveCount(0);

  const swap = async (name: string): Promise<void> => {
    await press(ana, 'Change settings');
    await ana.getByRole('dialog').getByText(name, { exact: true }).click();
    await press(ana, 'Done');
    await expect(ana.getByText(`${name}, 1 lap`)).toBeVisible();
  };
  await swap('Monza');
  await expect(ben.getByText('Monza, 1 lap')).toBeVisible();
  await press(ana, 'Start race');
  await expect(ben.locator('.live')).toBeVisible();
  const monza = await walls(ben);

  // Ben still looks at the result while Ana picks the next track and starts.
  await press(ana, 'Give up');
  await press(ana, 'Really give up?');
  await ana.getByRole('dialog').getByRole('button', { name: 'Lobby' }).click();
  await expect(ben.getByRole('dialog').getByRole('heading')).toHaveText('Ben wins');
  await swap('Monaco');
  expect(await walls(ben)).toBe(monza);
  await press(ana, 'Start race');
  await expect(ben.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await walls(ben)) === (await walls(ana))).toBe(true);
  expect(await walls(ben)).not.toBe(monza);
});

test('the host changes every other setting, and the lobby shows it', async ({ browser }) => {
  const ana = await visit(browser);
  await createAccount(ana, 'Setup Ana');
  await press(ana, 'Create race');
  await press(ana, 'Change settings');
  const settings = ana.getByRole('dialog');
  const lobby = ana.locator('.lobby > .panel');
  const rated = settings.getByLabel('Rated');
  await expect(rated).toBeDisabled();
  await settings.getByLabel('Laps').selectOption('3');
  await expect(lobby).toContainText('3 laps');
  await settings.getByText('Oil', { exact: true }).click();
  await settings.getByText('Turbo', { exact: true }).click();
  await expect(lobby).toContainText('Zones: gravel');
  await settings.getByText('Blitz', { exact: true }).click();
  await rated.check();
  await expect(lobby).toContainText('Rated: the result changes your Blitz rating.');
  await settings.getByText('All cars', { exact: true }).click();
  await expect(rated).toBeDisabled();
  await expect(lobby).toContainText('everyone can take any car');
  await press(ana, 'Done');
  await expect(settings).toHaveCount(0);
  await expect(ana.getByRole('button', { name: 'Set up car' })).toBeVisible();
});
