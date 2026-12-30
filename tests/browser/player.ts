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
