import { expect, test, type Page } from '@playwright/test';
import { farmPlaces, gameToPage, showShopItem, tileToPage } from './world';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 20_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const sim = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${fn}`) as (a: unknown) => T, arg);
const count = (page: Page, item: string) => sim<number>(page, 'return sim.state.inventory.slots.reduce((n, s) => n + (s && s.item === arg ? s.count : 0), 0);', item);
const teleport = (page: Page, tx: number, ty: number) => sim<boolean>(page, 'return sim.dispatch({ type: "debugTeleport", x: arg.tx * 16 + 8, y: arg.ty * 16 + 12 }).ok;', { tx, ty });

async function clickUi(page: Page, name: string): Promise<void> {
  const p = await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name);
  expect(p, name).not.toBeNull();
  const at = await gameToPage(page, p!.x, p!.y);
  await page.mouse.click(at.x, at.y);
}

async function clickTile(page: Page, tx: number, ty: number, button: 'left' | 'right' = 'left'): Promise<void> {
  const at = await tileToPage(page, tx, ty);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button });
}

async function select(page: Page, item: string): Promise<void> {
  const slot = await sim<number>(page, 'return sim.state.inventory.slots.findIndex((s) => s?.item === arg);', item);
  expect(slot, item).toBeGreaterThanOrEqual(0);
  await sim(page, 'sim.dispatch({ type: "selectSlot", index: arg });', slot);
}

test('v0.2 crops: the cart sells the new seeds over two pages; a carrot and a pumpkin grow and are harvested', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  const places = await farmPlaces(page);

  // Open the cart at 9:00.
  await sim(page, 'sim.dispatch({ type: "debugAdvanceTime", minutes: 9 * 60 - sim.state.time.minute });');
  expect(await teleport(page, places.atCart.tx, places.atCart.ty)).toBe(true);
  await clickTile(page, places.cart.tx, places.cart.ty, 'right');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.shopOpen())).toBe(true);

  // Page 1 starts with seeds; the saplings are further on.
  expect(await page.evaluate(() => window.__MY_FARM__!.uiTarget('shop.page.next'))).not.toBeNull();
  await clickUi(page, 'shop.buy.seed.carrot');
  await expect.poll(() => count(page, 'seed.carrot')).toBe(1);
  await showShopItem(page, 'seed.pumpkin');
  await clickUi(page, 'shop.buy.seed.pumpkin');
  await expect.poll(() => count(page, 'seed.pumpkin')).toBe(1);
  await showShopItem(page, 'sapling.apple');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.shopOpen())).toBe(false);

  // Till two field tiles, plant, grow, harvest.
  const a = { tx: places.field.tx + 2, ty: places.field.ty + 2 };
  const b = { tx: a.tx + 1, ty: a.ty };
  expect(await teleport(page, a.tx, a.ty + 1)).toBe(true);
  await select(page, 'tool.hoe');
  await clickTile(page, a.tx, a.ty);
  await clickTile(page, b.tx, b.ty);
  await expect.poll(() => sim(page, 'return Object.keys(sim.state.farming.maps["map.farm"].soil).length;')).toBe(2);
  await select(page, 'seed.carrot');
  await clickTile(page, a.tx, a.ty);
  await select(page, 'seed.pumpkin');
  await clickTile(page, b.tx, b.ty);
  await expect.poll(() => sim(page, 'return Object.values(sim.state.farming.maps["map.farm"].soil).map((s) => s.crop?.id).sort();')).toEqual(['crop.carrot', 'crop.pumpkin']);
  for (let d = 0; d < 12; d++) await sim(page, 'sim.dispatch({ type: "debugGrowCrops" });');
  await clickTile(page, a.tx, a.ty, 'right');
  await clickTile(page, b.tx, b.ty, 'right');
  await expect.poll(() => count(page, 'crop.carrot')).toBe(1);
  await expect.poll(() => count(page, 'crop.pumpkin')).toBe(1);
  expect(errors).toEqual([]);
});
