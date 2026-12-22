import { expect, test, type Page } from '@playwright/test';

/** Clicks a named UI target (game pixels) on the canvas. */
async function clickTarget(page: Page, name: string): Promise<void> {
  await expect.poll(() => page.evaluate((n) => window.__MY_FARM__?.uiTarget(n) ?? null, name), { timeout: 5000 }).not.toBeNull();
  const p = (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name))!;
  const box = (await page.locator('canvas').boundingBox())!;
  await page.mouse.click(box.x + (p.x * box.width) / 512, box.y + (p.y * box.height) / 288);
}

async function atTitle(page: Page, url: string, errors: string[] = []): Promise<void> {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
}

const inGame = (page: Page) => page.waitForFunction(() => window.__MY_FARM__?.screen === 'game' && window.__MY_FARM__.ready);

const snapshot = (page: Page) =>
  page.evaluate(() => {
    const s = window.__MY_FARM__!.sim.state;
    return { day: s.time.day, minute: s.time.minute, money: s.economy.money, slots: s.inventory.slots.map((x) => (x ? `${x.item}x${x.count}` : null)) };
  });

test('title -> new game -> sleep -> reload -> Continue restores the day, inventory and money', async ({ page }) => {
  const errors: string[] = [];
  await atTitle(page, './?intro=0&lang=en&seed=3', errors);
  // No save yet: no Continue.
  expect(await page.evaluate(() => window.__MY_FARM__!.uiTarget('title.continue'))).toBeNull();
  await clickTarget(page, 'title.new');
  await inGame(page);

  await page.evaluate(() => {
    const sim = window.__MY_FARM__!.sim;
    sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'item.wood', count: 17 }, { item: 'seed.potato', count: 4 }] });
    sim.dispatch({ type: 'debugAddMoney', amount: 250 });
  });
  // Walk to the door and sleep through the dialog.
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(150);
  await page.keyboard.up('ArrowUp');
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.dialogOpen())).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.lastSavedDay()), { timeout: 8000 }).toBe(2);
  const before = await snapshot(page);
  expect(before.day).toBe(2);
  expect(before.slots).toContain('item.woodx17');

  // Play on without sleeping: lost when the page is reloaded.
  await page.evaluate(() => window.__MY_FARM__!.sim.dispatch({ type: 'debugAddMoney', amount: 999 }));
  await page.reload();
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
  await clickTarget(page, 'title.continue');
  await inGame(page);
  const after = await snapshot(page);
  expect(after).toEqual(before);
  expect(errors).toEqual([]);

  // New game over an existing save asks first.
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.pauseOpen())).toBe(true);
  expect(await page.evaluate(() => window.__MY_FARM__!.sim.paused)).toBe(true);
  await clickTarget(page, 'pause.quit');
  await clickTarget(page, 'quit.yes');
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
  await clickTarget(page, 'title.new');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.dialogOpen())).toBe(true);
  await clickTarget(page, 'confirm.no');
  expect(await page.evaluate(() => window.__MY_FARM__!.screen)).toBe('title');
  // A second game in the same page starts clean.
  await clickTarget(page, 'title.new');
  await clickTarget(page, 'confirm.yes');
  await inGame(page);
  const fresh = await snapshot(page);
  expect([fresh.day, fresh.money]).toEqual([1, 500]);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.hud().day)).toBe('Monday, day 1');
  expect(errors).toEqual([]);
});

test('a task completes: crafting a chest pays the reward and shows a notice', async ({ page }) => {
  await page.goto('./?intro=0&lang=en&seed=7&start=new');
  await inGame(page);
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
  await page.keyboard.press('t');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.tasksOpen())).toBe(true);
  const money = await page.evaluate(() => window.__MY_FARM__!.sim.state.economy.money);
  await page.evaluate(() => window.__MY_FARM__!.sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'item.wood', count: 50 }] }));
  await page.keyboard.press('e');
  await clickTarget(page, 'inventory.tab.crafting');
  await clickTarget(page, 'craft.recipe.chest');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('Task complete: Build a chest');
  const state = await page.evaluate(() => ({ done: window.__MY_FARM__!.sim.state.tasks.done, money: window.__MY_FARM__!.sim.state.economy.money }));
  expect(state.done).toEqual(['task.build-chest']);
  expect(state.money).toBe(money + 100);
});

test('settings: the game starts in Romanian and switching to English is remembered', async ({ page }) => {
  await atTitle(page, './?intro=0');
  expect(await page.evaluate(() => window.__MY_FARM__!.lang())).toBe('ro');
  expect(await page.evaluate(() => window.__MY_FARM__!.uiText('title.new'))).toBe('Joc nou');
  await clickTarget(page, 'title.settings');
  await clickTarget(page, 'settings.music.down');
  await clickTarget(page, 'settings.lang.en');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.uiText('settings.back'))).toBe('Back');
  expect(await page.evaluate(() => window.__MY_FARM__!.lang())).toBe('en');
  await clickTarget(page, 'settings.back');
  expect(await page.evaluate(() => window.__MY_FARM__!.uiText('title.new'))).toBe('New game');

  await page.reload();
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
  expect(await page.evaluate(() => window.__MY_FARM__!.uiText('title.new'))).toBe('New game');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('my-farm.settings') ?? '{}') as { lang: string; music: number });
  expect(stored.lang).toBe('en');
  expect(stored.music).toBeCloseTo(0.5);

  // In the game, from the pause menu, back to Romanian.
  await clickTarget(page, 'title.new');
  await inGame(page);
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
  await page.keyboard.press('Escape');
  await clickTarget(page, 'pause.settings');
  await clickTarget(page, 'settings.lang.ro');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__?.uiText('settings.back'))).toBe('Înapoi');
  expect(await page.evaluate(() => window.__MY_FARM__!.sim.paused)).toBe(true);
  await clickTarget(page, 'settings.back');
  await clickTarget(page, 'pause.continue');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.sim.paused)).toBe(false);
  // The click that closed the menu did not also swing the selected tool.
  await page.waitForTimeout(400);
  const energy = await page.evaluate(() => window.__MY_FARM__!.sim.state.energy);
  expect(energy.current).toBe(energy.max);
  expect(await page.evaluate(() => window.__MY_FARM__!.hud().day)).toBe('Luni, ziua 1');
});
