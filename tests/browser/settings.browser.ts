import { expect, test, type Page } from '@playwright/test';
import { visit } from './player.ts';

const PIN = '739164';
const theme = (page: Page) => page.locator('html');
const zone = (page: Page, name: string) => page.locator('form.panel').getByRole('checkbox', { name });

async function pickTheme(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('.theme-choice', { hasText: name }).click();
  await page.keyboard.press('Escape');
}

async function enter(page: Page, name: string, isNew: boolean): Promise<void> {
  await page.locator('.site-header .account-button').click();
  const dialog = page.locator('dialog.account');
  if (isNew) await dialog.getByRole('button', { name: 'Create an account instead' }).click();
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel(isNew ? 'PIN, 6 digits' : 'PIN').fill(PIN);
  if (isNew) await dialog.getByLabel('Repeat the PIN').fill(PIN);
  await dialog.locator('form').getByRole('button', { name: isNew ? 'Create account' : 'Log in' }).click();
  await expect(page.locator('.site-header .account-button')).toHaveText(name);
  await dialog.getByRole('button', { name: 'Close' }).click();
}

test('the theme and the zones follow an account to another device', async ({ browser }) => {
  // What was chosen as a guest goes into the new account.
  const pc = await visit(browser);
  await pickTheme(pc, 'Winter');
  await zone(pc, 'Oil').uncheck({ force: true });
  await enter(pc, 'Olga', true);
  await expect(theme(pc)).toHaveAttribute('data-theme', 'winter');

  const phone = await visit(browser);
  await expect(theme(phone)).toHaveAttribute('data-theme', 'neon');
  await expect(zone(phone, 'Oil')).toBeChecked();
  await enter(phone, 'Olga', false);
  await expect(theme(phone)).toHaveAttribute('data-theme', 'winter');
  await expect(zone(phone, 'Oil')).not.toBeChecked();
  await expect(zone(phone, 'Turbo')).toBeChecked();

  // A change shows on the other device right away, also in its list of themes.
  await pickTheme(phone, 'Tokyo night');
  await expect(theme(pc)).toHaveAttribute('data-theme', 'tokyo');
  await expect(pc.locator('input[name=theme][value=tokyo]')).toBeChecked();

  // What is chosen without a connection is saved when it is back.
  let isDown = false;
  let cut = (): void => {};
  await pc.routeWebSocket(/\/ws$/, (socket) => {
    if (isDown) return void socket.close();
    socket.connectToServer();
    cut = () => void socket.close();
  });
  await pc.reload();
  await expect(theme(pc)).toHaveAttribute('data-theme', 'tokyo');
  await expect(pc.locator('.site-header .account-button')).toHaveText('Olga');
  isDown = true;
  cut();
  await expect(pc.getByText('Lost the connection')).toBeVisible();
  await pickTheme(pc, 'Space');
  isDown = false;
  await expect(theme(phone)).toHaveAttribute('data-theme', 'space', { timeout: 15_000 });
  await expect(theme(pc)).toHaveAttribute('data-theme', 'space');
});
