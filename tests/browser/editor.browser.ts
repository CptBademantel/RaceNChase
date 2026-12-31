import { expect, test, type Page } from '@playwright/test';
import { signUp, visit } from './player.ts';

/** Clicks on a point of the paper, counted in squares from the top left. */
async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  const at = await page.locator('svg.paper').evaluate((paper, point) => {
    const { x, y } = new DOMPoint(point.x, point.y).matrixTransform((paper as SVGSVGElement).getScreenCTM()!);
    return { x, y };
  }, { x, y });
  await page.mouse.click(at.x, at.y);
}

test('somebody draws a track, saves it and races on it', async ({ browser }) => {
  const page = await visit(browser);
  await page.getByRole('button', { name: 'Draw your own track' }).click();
  for (const [x, y] of [[2, 2], [40, 2], [40, 30], [2, 30]] as const) await clickPoint(page, x, y);
  await page.getByRole('button', { name: 'Close wall' }).click();
  for (const [x, y] of [[12, 10], [30, 10], [30, 22], [12, 22]] as const) await clickPoint(page, x, y);
  await page.getByRole('button', { name: 'Close wall' }).click();
  await clickPoint(page, 20, 2);
  await clickPoint(page, 20, 10);
  await page.locator('#track-name').fill('Test Ring');
  await page.getByRole('button', { name: 'Save track' }).click();
  // Only accounts have tracks, and nothing gets lost while a guest makes one.
  await signUp(page, 'Dora');
  await page.getByRole('button', { name: 'Save track' }).click();

  await expect(page.getByRole('heading', { name: 'New race' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change Test Ring' })).toBeVisible();
  await page.getByRole('radio', { name: 'Test Ring' }).check({ force: true });
  await page.getByRole('button', { name: 'Create race' }).click();
  await page.getByRole('button', { name: 'Add AI opponent' }).click();
  await page.getByRole('button', { name: 'Start race' }).click();
  await expect(page.getByRole('heading', { name: 'your turn' })).toBeVisible();
  await expect(page.getByText('Test Ring')).toBeVisible();
});
