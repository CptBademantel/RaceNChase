import { expect, test, type Browser, type Page } from '@playwright/test';
import { visit } from './player.ts';

async function visitAs(browser: Browser, name: string): Promise<Page> {
  const page = await visit(browser);
  await page.locator('.friends').getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Create an account instead' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('PIN, 6 digits').fill('739164');
  await page.getByLabel('Repeat the PIN').fill('739164');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Close' }).click();
  return page;
}

test('friends see requests, who is online and invites on the start page', async ({ browser }) => {
  const mia = await visitAs(browser, 'Mia');
  const jonas = await visitAs(browser, 'Jonas');
  const panel = jonas.locator('.friends');
  await expect(panel).toContainText('No friends yet');

  await mia.getByRole('button', { name: 'Add or manage' }).click();
  await mia.getByLabel('Add a friend by name').fill('Jonas');
  await mia.getByRole('button', { name: 'Ask' }).click();
  await mia.getByRole('button', { name: 'Close' }).click();
  await expect(mia.locator('.friends')).toContainText('Not answered yet: Jonas');

  await expect(panel).toContainText('Mia wants to be your friend.');
  await panel.getByRole('button', { name: 'Accept' }).click();
  await expect(panel.locator('.online')).toHaveText('Mia online');

  await mia.getByRole('button', { name: 'Create race' }).click();
  await mia.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(panel).toContainText('Mia invites you to race on');
  await panel.getByRole('button', { name: 'Look' }).click();
  await expect(jonas.locator('.lobby')).toBeVisible();
  await jonas.getByRole('link', { name: 'Race n Chase' }).click();
  await panel.getByRole('button', { name: 'No thanks' }).click();
  await expect(panel).not.toContainText('invites you');

  await mia.context().close();
  await expect(panel).toContainText('Offline: Mia');
});
