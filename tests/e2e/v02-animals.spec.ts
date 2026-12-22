import { expect, test, type Page } from '@playwright/test';
import { farmPlaces, gameToPage, showShopItem, tileToPage } from './world';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 20_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);
const count = (page: Page, item: string) => run<number>(page, 'return sim.state.inventory.slots.reduce((n, s) => n + (s && s.item === arg ? s.count : 0), 0);', item);
const teleport = (page: Page, t: { tx: number; ty: number }) => run<boolean>(page, 'return sim.dispatch({ type: "debugTeleport", x: arg.tx * 16 + 8, y: arg.ty * 16 + 12 }).ok;', t);
const select = (page: Page, item: string) => run(page, 'sim.dispatch({ type: "selectSlot", index: sim.state.inventory.slots.findIndex((s) => s?.item === arg) });', item);

async function clickUi(page: Page, name: string): Promise<void> {
  const p = await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name);
  expect(p, name).not.toBeNull();
  const at = await gameToPage(page, p!.x, p!.y);
  await page.mouse.click(at.x, at.y);
}

async function clickTile(page: Page, t: { tx: number; ty: number }, button: 'left' | 'right' = 'left'): Promise<void> {
  const at = await tileToPage(page, t.tx, t.ty);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button });
}

async function buy(page: Page, item: string): Promise<void> {
  await showShopItem(page, item);
  await clickUi(page, `shop.buy.${item}`);
}

test('v0.2 animals: buy a coop and a chicken, feed it hay, collect an egg the next morning', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  const places = await farmPlaces(page);
  await run(page, 'sim.dispatch({ type: "debugAddMoney" }); sim.dispatch({ type: "debugAddMoney" }); sim.dispatch({ type: "debugSetWeather", weather: "sunny" });');
  await run(page, 'sim.dispatch({ type: "debugAdvanceTime", minutes: 9 * 60 - sim.state.time.minute });');

  // A chicken needs a coop first.
  expect(await teleport(page, places.atCart)).toBe(true);
  await clickTile(page, places.cart, 'right');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.shopOpen())).toBe(true);
  await buy(page, 'animal.chicken');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('coteț');
  await buy(page, 'place.coop');
  await buy(page, 'item.hay');
  await buy(page, 'item.hay');
  await expect.poll(() => count(page, 'place.coop')).toBe(1);
  expect(await count(page, 'item.hay')).toBe(2);
  await page.keyboard.press('Escape');

  // Place the coop on the pasture: the pointer tile is the middle of its bottom row.
  const spot = await run<{ tx: number; ty: number }>(page, 'const z = sim.maps.get("map.farm").zones.find((q) => q.type === "pasture"); return { tx: z.x / 16 + 6, ty: z.y / 16 + 4 };');
  expect(await teleport(page, { tx: spot.tx, ty: spot.ty + 1 })).toBe(true);
  await select(page, 'place.coop');
  await clickTile(page, spot);
  await expect.poll(() => run(page, 'return sim.state.world.maps["map.farm"].objects.some((o) => o.type === "object.coop");')).toBe(true);

  // Now the cart sells the chicken.
  expect(await teleport(page, places.atCart)).toBe(true);
  await clickTile(page, places.cart, 'right');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.shopOpen())).toBe(true);
  const money = await run<number>(page, 'return sim.state.economy.money;');
  await buy(page, 'animal.chicken');
  await expect.poll(() => run(page, 'return sim.state.animals.maps["map.farm"].animals.length;')).toBe(1);
  // 300 for the chicken, +100 for the "first animal" task
  expect(await run<number>(page, 'return sim.state.economy.money;')).toBe(money - 300 + 100);
  await page.keyboard.press('Escape');

  // Hay into the coop: the chicken eats one at once.
  expect(await teleport(page, { tx: spot.tx, ty: spot.ty + 1 })).toBe(true);
  await select(page, 'item.hay');
  await clickTile(page, spot, 'right');
  await expect.poll(() => run(page, 'return sim.state.world.maps["map.farm"].objects.find((o) => o.type === "object.coop").hay;')).toBe(1);
  expect(await run(page, 'return sim.state.animals.maps["map.farm"].animals[0].fed;')).toBe(true);

  // Next morning there is an egg; after 7:00 the chicken is out and a right click collects it.
  await run(page, 'sim.dispatch({ type: "debugNextDay" }); sim.dispatch({ type: "debugSetWeather", weather: "sunny" }); sim.dispatch({ type: "debugAdvanceTime", minutes: 8 * 60 - sim.state.time.minute });');
  expect(await run(page, 'return sim.state.animals.maps["map.farm"].animals[0].ready;')).toBe(true);
  await expect.poll(() => run(page, 'return sim.state.animals.maps["map.farm"].animals[0].inside;'), { timeout: 10_000 }).toBe(false);
  // stand below the chicken and hold it still for the click
  const hen = await run<{ tx: number; ty: number }>(page, 'const a = sim.state.animals.maps["map.farm"].animals[0]; a.act = "idle"; a.timer = 30; return { tx: Math.floor(a.x / 16), ty: Math.floor((a.y - 1) / 16) };');
  await teleport(page, { tx: hen.tx, ty: hen.ty + 1 });
  await clickTile(page, hen, 'right');
  await expect.poll(() => run<number>(page, 'return ["product.egg", "product.egg-brown"].reduce((n, id) => n + sim.state.inventory.slots.reduce((m, s) => m + (s && s.item === id ? s.count : 0), 0), 0);')).toBe(1);
  expect(errors).toEqual([]);
});
