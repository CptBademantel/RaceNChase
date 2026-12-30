import { expect, test, type Page } from '@playwright/test';
import { drive, visit } from './player.ts';

/** Counts every tone and noise that the page starts. */
async function count(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const counter = window as unknown as { started: number };
    counter.started = 0;
    for (const { prototype } of [OscillatorNode, AudioBufferSourceNode]) {
      const { start } = prototype;
      prototype.start = function (this: AudioScheduledSourceNode, ...args: []) {
        counter.started++;
        return start.apply(this, args);
      };
    }
  });
  await page.reload();
  return () => page.evaluate(() => (window as unknown as { started: number }).started);
}

test('effects and music can be turned off one by one, and stay off', async ({ browser }) => {
  const page = await visit(browser);
  const started = await count(page);
  const effects = page.getByRole('checkbox', { name: 'Sound effects' });
  const music = page.getByRole('checkbox', { name: 'Music' });
  await expect(page.getByRole('button', { name: 'Drive alone' })).toBeVisible();
  expect(await started()).toBe(0);

  // The first click starts the music, which goes on by itself.
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect.poll(started).toBeGreaterThan(0);
  const before = await started();
  await expect.poll(started, { timeout: 10_000 }).toBeGreaterThan(before);

  await music.uncheck();
  await page.keyboard.press('Escape');
  const quiet = await started();
  await page.waitForTimeout(3000);
  expect(await started()).toBe(quiet);

  // Without music, all there is to hear are the effects.
  await page.getByRole('button', { name: 'Drive alone' }).click();
  await drive(page, '6');
  await expect.poll(started).toBeGreaterThan(quiet);

  await page.getByRole('button', { name: 'Settings' }).click();
  await effects.uncheck();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page).toHaveTitle(/^Your turn/);
  await drive(page, '6');
  expect(await started()).toBe(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(effects).not.toBeChecked();
  await expect(music).not.toBeChecked();

  // Moving the volume turns the sound back on.
  await page.getByRole('slider', { name: 'Music, volume' }).fill('30');
  await expect(music).toBeChecked();
  await expect.poll(started).toBeGreaterThan(0);
});

test('the volume follows an account to another device', async ({ browser }) => {
  const pc = await visit(browser);
  await pc.getByRole('button', { name: 'Settings' }).click();
  await pc.getByRole('slider', { name: 'Sound effects, volume' }).fill('25');
  await pc.getByRole('checkbox', { name: 'Music' }).uncheck();
  await pc.keyboard.press('Escape');

  const enter = async (page: Page, isNew: boolean): Promise<void> => {
    await page.locator('.site-header .account-button').click();
    const dialog = page.locator('dialog.account');
    if (isNew) await dialog.getByRole('button', { name: 'Create an account instead' }).click();
    await dialog.getByLabel('Name').fill('Sven');
    await dialog.getByLabel(isNew ? 'PIN, 6 digits' : 'PIN').fill('739164');
    if (isNew) await dialog.getByLabel('Repeat the PIN').fill('739164');
    await dialog.locator('form').getByRole('button', { name: isNew ? 'Create account' : 'Log in' }).click();
    await expect(page.locator('.site-header .account-button')).toHaveText('Sven');
    await dialog.getByRole('button', { name: 'Close' }).click();
  };
  await enter(pc, true);
  const phone = await visit(browser);
  await enter(phone, false);
  await phone.getByRole('button', { name: 'Settings' }).click();
  await expect(phone.getByRole('slider', { name: 'Sound effects, volume' })).toHaveValue('25');
  await expect(phone.getByRole('checkbox', { name: 'Music' })).not.toBeChecked();
  await expect(phone.getByRole('checkbox', { name: 'Sound effects' })).toBeChecked();
});
