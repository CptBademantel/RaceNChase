import { expect, test, type Browser, type Page } from '@playwright/test';
import { createAccount, Delay, visit } from './player.ts';

// What happens when the answers of the server take longer than the next click.

async function visitSlowly(browser: Browser): Promise<{ page: Page; delay: Delay }> {
  const delay = new Delay();
  return { page: await visit(browser, undefined, '', delay), delay };
}

const atHome = (page: Page) => expect(page.getByRole('heading', { name: 'New race' })).toBeVisible();
/** Long enough for a late message to do its harm. */
const settle = (page: Page) => page.waitForTimeout(300);

test('a race that somebody has left does not come back', async ({ browser }) => {
  const { page, delay } = await visitSlowly(browser);
  await page.getByRole('button', { name: 'Drive alone' }).click();
  await expect(page).toHaveTitle(/^Your turn/);
  const race = page.url();
  delay.hold();
  await page.keyboard.press('6');
  await page.getByRole('button', { name: 'All races' }).click();
  await atHome(page);
  delay.release();
  await settle(page);
  await atHome(page);
  expect(page.url()).not.toContain('#');

  // The same with the Back button of the browser, and forward again.
  await page.goBack();
  await expect(page).toHaveTitle(/^Your turn/);
  expect(page.url()).toBe(race);
  await expect(page.locator('.car-card .stat', { hasText: 'Turns' })).toContainText('1');
  await page.keyboard.press('5');
  await expect(page.locator('.car-card .stat', { hasText: 'Turns' })).toContainText('2');
});

test('a race that is still being made does not open over another page', async ({ browser }) => {
  const { page, delay } = await visitSlowly(browser);
  // The button waits for the best runs.
  await expect(page.getByRole('button', { name: 'Drive alone' })).toBeVisible();
  delay.hold();
  await page.getByRole('button', { name: 'Drive alone' }).click();
  await page.getByRole('button', { name: 'Draw your own track' }).click();
  delay.release();
  await settle(page);
  await expect(page.getByRole('heading', { name: 'Draw the outer wall' })).toBeVisible();
});

test('a message is not sent to another race, and stays for the one it was meant for', async ({ browser }) => {
  const lobby = async (page: Page): Promise<string> => {
    await page.getByRole('button', { name: 'Create race' }).click();
    return new URL(await page.getByLabel('Link to join').inputValue()).hash;
  };
  const other = await visit(browser);
  const second = await lobby(other);
  const { page, delay } = await visitSlowly(browser);
  await createAccount(page, 'Fay');
  const first = await lobby(page);
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('Hello');
  await box.press('Enter');
  await expect(box).toHaveValue('');
  await expect(page.getByRole('log')).toContainText('Hello');

  delay.hold();
  await page.evaluate((hash) => void (location.hash = hash), second);
  await box.fill('Only for the first race');
  await box.press('Enter');
  delay.release();
  await expect(page.getByRole('heading', { name: `Race ${second.slice(1)}` })).toBeVisible();
  await settle(page);
  await expect(other.getByRole('log')).toBeEmpty();
  await page.evaluate((hash) => void (location.hash = hash), first);
  await expect(page.getByRole('heading', { name: `Race ${first.slice(1)}` })).toBeVisible();
  await expect(box).toHaveValue('Only for the first race');
  await expect(page.getByRole('log')).not.toContainText('Only for');
});

/** A finished drawing, as the editor remembers it. */
const DRAWING = {
  id: null, name: 'Submitted', width: 56, height: 34, outer: [{ x: 2, y: 2 }, { x: 40, y: 2 }, { x: 40, y: 30 }, { x: 2, y: 30 }], outerClosed: true,
  inner: [{ x: 12, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 22 }, { x: 12, y: 22 }], innerClosed: true, line: [{ x: 20, y: 2 }, { x: 20, y: 10 }], reversed: false, zones: [], openZone: null,
};

test('changes to a track after a click on "Save" are kept', async ({ browser }) => {
  const { page, delay } = await visitSlowly(browser);
  await createAccount(page, 'Gil');
  const draw = async (name: string): Promise<void> => {
    await page.evaluate((drawing) => localStorage.setItem('race-n-chase-drawing', JSON.stringify(drawing)), { ...DRAWING, name });
    await page.getByRole('button', { name: 'Draw your own track' }).click();
  };
  const draft = () => page.evaluate(() => localStorage.getItem('race-n-chase-drawing'));
  await draw('Submitted');
  delay.hold();
  await page.getByRole('button', { name: 'Save track' }).click();
  await page.locator('#track-name').fill('Changed');
  await page.waitForTimeout(1000);
  delay.release();
  await expect(page.getByText('saved as it was when you clicked')).toBeVisible();
  await expect(page.locator('#track-name')).toHaveValue('Changed');
  expect(await draft()).toContain('Changed');

  // Whoever has left the editor stays where they are, and the drawing is done.
  await page.locator('#track-name').fill('Left');
  delay.hold();
  await page.getByRole('button', { name: 'Save track' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'New tournament' }).click();
  await page.waitForTimeout(1000);
  delay.release();
  await expect(page.getByText('Your track is saved. You and your friends')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New tournament' })).toBeVisible();
  expect(await draft()).toBeNull();
});

test('an error does not turn back the clock of a race', async ({ browser }) => {
  const page = await visit(browser);
  await page.getByRole('radio', { name: 'Blitz' }).check({ force: true });
  await page.getByRole('button', { name: 'Drive alone' }).click();
  const clock = page.locator('.headline .clock');
  const left = async (): Promise<number> => Number((await clock.textContent())!.split(':').at(-1));
  await expect.poll(left).toBeLessThan(28);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Nobody');
  await page.getByLabel('PIN', { exact: true }).fill('739164');
  await page.getByLabel('PIN', { exact: true }).press('Enter');
  await expect(page.getByRole('alert')).toContainText('wrong');
  expect(await left()).toBeLessThan(28);
});
