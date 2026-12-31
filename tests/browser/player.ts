import { expect, type Browser, type Page } from '@playwright/test';

export const OPEN_PORT = 3101;
export const INVITE_ONLY_PORT = 3102;
/** The admin of the invite-only server. */
export const HOST = { name: 'Host', pin: '482915' } as const;

/** Holds back what the server sends to a page, like a slow network. Everything still arrives in order. */
export class Delay {
  #held: (() => void)[] | null = null;

  hold(): void {
    this.#held = [];
  }

  release(): void {
    const held = this.#held ?? [];
    this.#held = null;
    for (const pass of held) pass();
  }

  async on(page: Page): Promise<void> {
    await page.routeWebSocket('**/ws', (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (this.#held) this.#held.push(() => socket.send(message));
        else socket.send(message);
      });
    });
  }
}

/** A page of somebody new, with a browser of their own. The test fails when anything goes wrong in its scripts. */
export async function visit(browser: Browser, port = OPEN_PORT, path = '', delay?: Delay): Promise<Page> {
  // The moving backgrounds would take most of the time.
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await delay?.on(page);
  page.on('pageerror', (error) => expect.soft(error, 'an error in the page').toBeNull());
  await page.goto(`http://127.0.0.1:${port}/${path}`);
  return page;
}

/** Fills in the form for a new account. */
export async function signUp(page: Page, name: string): Promise<void> {
  const window = page.locator('dialog.account');
  await window.getByLabel('Name', { exact: true }).fill(name);
  await window.getByLabel('PIN, 6 digits').fill('739164');
  await window.getByLabel('Repeat the PIN').fill('739164');
  await window.getByRole('button', { name: 'Create account' }).click();
  // The start page is drawn again after that, so a click before it can miss.
  await expect(page.locator('.site-header .account-button')).toHaveText(name);
}

/** The same from any page, and closes the window. */
export async function createAccount(page: Page, name: string): Promise<void> {
  await page.locator('.site-header .account-button').click();
  await page.getByRole('button', { name: 'Create an account instead' }).click();
  await signUp(page, name);
  await page.locator('dialog.account').getByRole('button', { name: 'Close' }).click();
}

/** Drives with the keys 1 to 9, which lie like the points around the car. */
export async function drive(page: Page, keys: string): Promise<void> {
  for (const key of keys) {
    await expect(page).toHaveTitle(/^Your turn/);
    const turns = page.locator('.car-card.active .stat', { hasText: 'Turns' });
    const before = await turns.textContent();
    await page.keyboard.press(key);
    // The next car is up, or this one is again but a turn later.
    await expect.poll(async () => (await page.title()).startsWith('Your turn') && (await turns.textContent()) === before).toBe(false);
  }
}
