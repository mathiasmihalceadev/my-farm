import { expect, test, type Page } from '@playwright/test';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
  });
  await page.goto('./?intro=0&lang=en&start=new');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true);
  // Right click to focus: a left click would swing the selected tool.
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const state = (page: Page) =>
  page.evaluate(() => {
    const s = window.__MY_FARM__!.sim.state;
    return { x: s.player.x, y: s.player.y, facing: s.player.facing, day: s.time.day, minute: s.time.minute, hud: window.__MY_FARM__!.hud() };
  });

test('page loads with the farm, HUD and no errors', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  const canvas = page.locator('canvas');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  // Integer scaling of 512x288 to fit 1024x576.
  expect([box.width, box.height]).toEqual([1024, 576]);
  const s = await state(page);
  expect(s.day).toBe(1);
  expect(s.hud.day).toBe('Monday, day 1');
  expect(s.hud.clock).toMatch(/^06:\d0$/);
  expect(errors).toEqual([]);
});

test('player moves with the keyboard', async ({ page }) => {
  await startGame(page, []);
  const before = await state(page);
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(600);
  await page.keyboard.up('ArrowRight');
  const afterRight = await state(page);
  expect(afterRight.x).toBeGreaterThan(before.x + 20);
  expect(afterRight.facing).toBe('right');

  await page.keyboard.down('s');
  await page.waitForTimeout(300);
  await page.keyboard.up('s');
  const afterDown = await state(page);
  expect(afterDown.y).toBeGreaterThan(afterRight.y + 5);
  expect(afterDown.facing).toBe('down');
});

test('F3 debug menu: next day changes the day counter', async ({ page }) => {
  await startGame(page, []);
  await page.keyboard.press('F3');
  await page.keyboard.press('2');
  await expect.poll(async () => (await state(page)).day).toBe(2);
  await expect.poll(async () => (await state(page)).hud.day).toBe('Tuesday, day 2');
  await page.keyboard.press('1');
  await expect.poll(async () => (await state(page)).minute).toBeGreaterThanOrEqual(420);
});

test('sleeping at the house door starts a new day', async ({ page }) => {
  await startGame(page, []);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(150);
  await page.keyboard.up('ArrowUp');
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.dialogOpen())).toBe(true);
  expect(await page.evaluate(() => window.__MY_FARM__!.sim.paused)).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).day, { timeout: 5000 }).toBe(2);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.sim.paused)).toBe(false);
  expect((await state(page)).hud.clock).toMatch(/^06:/);
});
