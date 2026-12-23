import { expect, test, type Page } from '@playwright/test';
import { gameToPage, showRecipe, tileToPage } from './world';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 20_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);

async function clickUi(page: Page, name: string): Promise<void> {
  const p = await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name);
  expect(p, name).not.toBeNull();
  const at = await gameToPage(page, p!.x, p!.y);
  await page.mouse.click(at.x, at.y);
}

test('v0.2 decorations: page through the crafting tab, craft a post lantern, place it, it stands where clicked', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  await run(page, 'sim.dispatch({ type: "debugGiveItems", items: [{ item: "item.wood", count: 10 }, { item: "item.stone", count: 10 }] });');

  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.inventoryOpen())).toBe(true);
  await clickUi(page, 'inventory.tab.crafting');
  // the last recipes (the well) are on a later page; the pager wraps back around to the lantern
  expect(await page.evaluate(() => window.__MY_FARM__!.uiTarget('craft.recipe.well'))).toBeNull();
  await showRecipe(page, 'recipe.well');
  expect(await page.evaluate(() => window.__MY_FARM__!.uiTarget('craft.recipe.lantern-post'))).toBeNull();
  await showRecipe(page, 'recipe.lantern-post');
  await clickUi(page, 'craft.recipe.lantern-post');
  await expect.poll(() => run<number>(page, 'return sim.state.inventory.slots.filter((s) => s?.item === "place.lantern-post").length;')).toBe(1);
  expect(await run<number>(page, 'return sim.state.inventory.slots.reduce((n, s) => n + (s?.item === "item.wood" ? s.count : 0), 0);')).toBe(6);
  await page.keyboard.press('e');

  // Place it on a free tile next to the farmer.
  const spot = await run<{ tx: number; ty: number }>(page, `
    const map = sim.maps.get('map.farm');
    const px = Math.floor(sim.state.player.x / 16), py = Math.floor(sim.state.player.y / 16);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = px + dx, y = py + dy, i = y * map.width + x;
      if (!map.blocked[i] && !map.occupant[i] && !map.path[i] && !map.zones.some((z) => z.width > 0 && x * 16 + 8 >= z.x && x * 16 + 8 < z.x + z.width && y * 16 + 8 >= z.y && y * 16 + 8 < z.y + z.height)) return { tx: x, ty: y };
    }
    return null;`);
  expect(spot).not.toBeNull();
  await run(page, 'sim.dispatch({ type: "selectSlot", index: sim.state.inventory.slots.findIndex((s) => s?.item === "place.lantern-post") });');
  const at = await tileToPage(page, spot.tx, spot.ty);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect
    .poll(() => run(page, 'const m = sim.maps.get("map.farm"); const id = m.occupant[arg.ty * m.width + arg.tx]; return sim.state.world.maps["map.farm"].objects.find((o) => o.id === id)?.type ?? null;', spot))
    .toBe('object.lantern-post');
  expect(errors).toEqual([]);
});

test('v0.2 hotbar: hovering an item shows its name above the bar', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  expect(await page.evaluate(() => window.__MY_FARM__!.uiTarget('hotbar.label'))).toBeNull();
  const slot = await page.evaluate(() => window.__MY_FARM__!.uiTarget('hotbar.0'));
  const at = await gameToPage(page, slot!.x, slot!.y);
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.uiTarget('hotbar.label'))).not.toBeNull();
  // an empty slot shows nothing
  const empty = await page.evaluate(() => window.__MY_FARM__!.uiTarget('hotbar.11'));
  const e = await gameToPage(page, empty!.x, empty!.y);
  await page.mouse.move(e.x, e.y);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.uiTarget('hotbar.label'))).toBeNull();
  expect(errors).toEqual([]);
});
