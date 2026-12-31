import { expect, test } from '@playwright/test';
import { HOST, INVITE_ONLY_PORT, visit } from './player.ts';

test('a player reports a message, and an admin deletes it', async ({ browser }) => {
  const host = await visit(browser, INVITE_ONLY_PORT);
  await host.getByLabel('Name').fill(HOST.name);
  await host.getByLabel('PIN').fill(HOST.pin);
  await host.locator('form').getByRole('button', { name: 'Log in' }).click();
  await host.getByRole('button', { name: HOST.name }).click();
  await host.getByText('Reports, invites and players').click();
  await host.getByLabel('Invite somebody').fill('Rita');
  await host.getByRole('button', { name: 'Make link' }).click();
  const link = new URL(await host.getByLabel('The link').inputValue());
  await host.getByRole('button', { name: 'Close' }).click();
  await host.getByRole('button', { name: 'Create race' }).click();
  await host.getByLabel('Message', { exact: true }).fill('Something bad');
  await host.getByRole('button', { name: 'Send' }).click();

  const rita = await visit(browser, INVITE_ONLY_PORT, link.hash);
  await rita.getByLabel('Name').fill('Rita');
  await rita.getByLabel('PIN, 6 digits').fill('739164');
  await rita.getByLabel('Repeat the PIN').fill('739164');
  await rita.getByRole('button', { name: 'Create account' }).click();
  await expect(rita.getByRole('heading', { name: 'New race' })).toBeVisible();
  await rita.goto(host.url());
  const chat = rita.getByRole('log', { name: 'Chat' });
  await expect(chat).toContainText('Something bad');
  await rita.getByRole('button', { name: `Report this message from ${HOST.name}` }).click();
  await rita.getByRole('button', { name: `Report this message from ${HOST.name}` }).click();
  await expect(rita.getByText('Thank you. The admins will look at it.')).toBeVisible();

  await host.getByRole('button', { name: HOST.name }).click();
  await host.getByText('Reports, invites and players').click();
  const account = host.locator('dialog.account');
  await expect(account).toContainText(`${HOST.name}: Something bad`);
  await account.getByLabel('Find a player').fill('rit');
  await expect(account.getByRole('button', { name: 'Make admin' })).toHaveCount(1);
  await account.getByRole('button', { name: 'Delete message' }).click();
  await account.getByRole('button', { name: 'Really delete?' }).click();
  await expect(chat).not.toContainText('Something bad');
  await expect(account).not.toContainText('Something bad');
});
