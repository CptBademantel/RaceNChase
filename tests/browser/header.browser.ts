import { expect, test } from '@playwright/test';
import { visit } from './player.ts';

test('the bar with the logo fits on a small phone', async ({ browser }) => {
  const page = await visit(browser);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.getByRole('link', { name: 'Race n Chase' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeInViewport({ ratio: 1 });
});
