import { defineConfig, devices } from '@playwright/test';

/** Clicks through the built game in a real browser. Run it with `npm run test:browser`. */
export default defineConfig({
  testDir: 'tests/browser',
  // Not "test" or "spec", which Vitest would pick up.
  testMatch: '*.browser.ts',
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], screenshot: 'only-on-failure' },
  webServer: { command: 'npm run build && node tests/browser/servers.ts', url: 'http://127.0.0.1:3101', timeout: 60_000 },
});
