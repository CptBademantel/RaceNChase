import { expect, test } from '@playwright/test';
import { HOST, INVITE_ONLY_PORT, visit } from './player.ts';

test('an admin invites somebody, who creates an account and logs in again', async ({ browser }) => {
  const host = await visit(browser, INVITE_ONLY_PORT);
  await expect(host.getByRole('heading', { name: 'Log in' })).toBeVisible();
  await expect(host.getByText('New race')).toHaveCount(0);
  await host.getByLabel('Name').fill(HOST.name);
  await host.getByLabel('PIN').fill('000001');
  await host.locator('form').getByRole('button', { name: 'Log in' }).click();
  await expect(host.getByRole('alert')).toHaveText('That name or PIN is wrong.');
  await host.getByLabel('PIN').fill(HOST.pin);
  await host.locator('form').getByRole('button', { name: 'Log in' }).click();
  await expect(host.getByRole('heading', { name: 'New race' })).toBeVisible();

  await host.getByRole('button', { name: HOST.name }).click();
  await host.getByText('Invites and players').click();
  await host.getByLabel('Invite somebody').fill('Ana');
  await host.getByRole('button', { name: 'Make link' }).click();
  const link = new URL(await host.getByLabel('The link').inputValue());

  const ana = await visit(browser, INVITE_ONLY_PORT, link.hash);
  await ana.getByLabel('Name').fill('Ana');
  await ana.getByLabel('PIN, 6 digits').fill('739164');
  await ana.getByLabel('Repeat the PIN').fill('739164');
  await ana.getByRole('button', { name: 'Create account' }).click();
  await expect(ana.getByRole('heading', { name: 'New race' })).toBeVisible();

  await ana.getByRole('button', { name: 'Ana', exact: true }).click();
  await ana.getByRole('button', { name: 'Log out' }).click();
  // The closed account window has a login form too.
  const gate = ana.locator('.gate');
  await expect(gate.getByRole('heading', { name: 'Log in' })).toBeVisible();
  await gate.getByLabel('Name').fill('ana');
  await gate.getByLabel('PIN').fill('739164');
  await gate.locator('form').getByRole('button', { name: 'Log in' }).click();
  await expect(ana.getByRole('button', { name: 'Ana', exact: true })).toBeVisible();
});
