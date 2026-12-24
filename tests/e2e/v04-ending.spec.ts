import { expect, test, type Page } from '@playwright/test';
import { tileToPage } from './world';

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);

async function click(page: Page, name: string): Promise<void> {
  const box = (await page.locator('canvas').boundingBox())!;
  await expect.poll(() => page.evaluate((n) => window.__MY_FARM__?.uiTarget(n) ?? null, name), { timeout: 10_000 }).not.toBeNull();
  const p = (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name))!;
  await page.mouse.click(box.x + (p.x * box.width) / 512, box.y + (p.y * box.height) / 288);
}

const ready = (page: Page) => page.waitForFunction(() => window.__MY_FARM__?.screen === 'game' && window.__MY_FARM__.ready, null, { timeout: 30_000 });

/** Home, to bed (the game saves), the page reloaded, Continue. */
async function sleepAndReload(page: Page, day: number): Promise<void> {
  await run(page, `
    sim.dispatch({ type: 'debugTravel', mapId: 'map.farm' });
    const d = sim.maps.get('map.farm').zones.find((z) => z.type === 'door');
    sim.dispatch({ type: 'debugTeleport', x: d.x + 8, y: d.y + 16 + 12 });
    sim.state.player.facing = 'up';
    sim.dispatch({ type: 'sleep' });`);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.lastSavedDay()), { timeout: 15_000 }).toBe(day);
  await page.reload();
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
  await click(page, 'title.continue');
  await ready(page);
}

/** The object a place stands for on the Codru map. */
const placeObject = (page: Page, place: string) =>
  run<{ x: number; y: number }>(page, 'const a = sim.state.places.at[arg]; const o = sim.state.world.maps[a.mapId].objects.find((q) => q.id === a.objectId); return { x: o.x, y: o.y };', place);

const notice = (page: Page) => page.evaluate(() => window.__MY_FARM__!.notice());

test('v0.4 stage 6: through the mist, the iele\'s blessing, Muma Pădurii and the ending, saving on the way', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&lang=en&seed=4242');
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
  await click(page, 'title.new');
  await ready(page);
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });

  // ------------------------------------------------ chapter 5 begins at the mist: without the moonstone it turns him back
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  expect(await run(page, 'return sim.dispatch({ type: "debugHeart", what: "mist" }).ok;')).toBe(true);
  await run(page, 'const i = sim.state.inventory.slots.findIndex((s) => s?.item === "item.moonstone"); sim.state.inventory.slots[i] = null;');
  const idol = await placeObject(page, 'site.mist-idol');
  // on the path beside the idol, facing the mist
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x - 24, y: arg.y + 20 }); sim.state.player.facing = "up";', idol);
  const startY = await run<number>(page, 'return sim.state.player.y;');
  await page.keyboard.down('w');
  await expect.poll(() => run<number>(page, 'return sim.state.heart.turned;'), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.keyboard.up('w');
  // (on a slow machine W may still be down when he is turned out, and he walks in and is turned back again)
  const turned = await run<number>(page, 'return sim.state.heart.turned;');
  await expect.poll(() => notice(page)).toContain('mist');
  expect(await run<number>(page, 'return sim.state.player.y;')).toBeGreaterThan(startY - 16 * 4);

  // with it the mist parts; the idol beside the path keeps grandfather's page
  await run(page, 'sim.dispatch({ type: "debugGiveItems", items: [{ item: "item.moonstone", count: 1 }] });');
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x + 16, y: arg.y + 2 }); sim.state.player.facing = "left";', idol);
  const at = await tileToPage(page, Math.floor(idol.x / 16), Math.floor((idol.y - 1) / 16));
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect.poll(() => run(page, 'return sim.state.story.pages.includes("page.heart-mist");')).toBe(true);
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x - 24, y: arg.y + 20 }); sim.state.player.facing = "up";', idol);
  await page.keyboard.down('w');
  await expect.poll(() => run(page, 'return sim.state.heart.mistOpened;'), { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(1500);
  await page.keyboard.up('w');
  expect(await run(page, 'return sim.state.heart.turned;')).toBe(turned);

  // ------------------------------------------------ first save
  await sleepAndReload(page, 2);
  expect(await run(page, 'return [sim.state.heart.mistOpened, sim.state.story.pages.includes("page.heart-mist")];')).toEqual([true, true]);

  // ------------------------------------------------ the iele at night: with the blessed candle, their trial and their blessing
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  const max = await run<number>(page, 'return sim.state.health.max;');
  expect(await run(page, 'return sim.dispatch({ type: "debugHeart", what: "iele" }).ok;')).toBe(true);
  await expect.poll(() => run<number>(page, 'return sim.state.heart.iele.length;')).toBeGreaterThan(0);
  await page.keyboard.down('w');
  await expect.poll(() => notice(page), { timeout: 10_000 }).toContain('candle');
  await page.keyboard.up('w');
  await expect.poll(() => run(page, 'return sim.state.heart.blessed;'), { timeout: 45_000 }).toBe(true);
  expect(await run<number>(page, 'return sim.state.health.max;')).toBe(max + 2);

  // ------------------------------------------------ second save
  await sleepAndReload(page, 3);
  expect(await run(page, 'return [sim.state.heart.blessed, sim.state.health.max];')).toEqual([true, max + 2]);

  // ------------------------------------------------ Muma Pădurii among the stones
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  expect(await run(page, 'return sim.dispatch({ type: "debugHeart", what: "boss" }).ok;')).toBe(true);
  await run(page, 'const i = sim.state.inventory.slots.findIndex((s) => s?.item === "weapon.sword-iron"); sim.dispatch({ type: "selectSlot", index: i });');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bossBar()?.enemy ?? null), { timeout: 10_000 }).toBe('enemy.muma-padurii');
  // the last of her strength, tired, right in front of him: he strikes with the mouse
  await run(page, `
    const m = sim.state.enemies.actors.find((a) => a.type === 'enemy.muma-padurii');
    m.phase = 2; m.hp = 1; m.mode = 'tired'; m.timer = 30;
    m.x = sim.state.player.x; m.y = sim.state.player.y - 20;
    sim.state.health.invulnerable = 1e9;`);
  const box = (await page.locator('canvas').boundingBox())!;
  for (let i = 0; i < 10 && !(await run(page, 'return sim.state.story.bosses.includes("enemy.muma-padurii");')); i++) {
    const s = (await run<{ x: number; y: number }>(page, 'const m = sim.state.enemies.actors.find((a) => a.type === "enemy.muma-padurii"); return { x: m.x, y: m.y - 30 };'))!;
    const p = (await page.evaluate(([x, y]) => window.__MY_FARM__!.worldToScreen(x!, y!), [s.x, s.y]))!;
    await page.mouse.click(box.x + (p.x * box.width) / 512, box.y + (p.y * box.height) / 288);
    await page.waitForTimeout(300);
  }
  expect(await run(page, 'return sim.state.heart.ending;')).toBe('playing');
  expect(await run(page, 'return sim.state.story.pages.includes("page.muma");')).toBe(true);

  // ------------------------------------------------ the ending: the words come, he reads them through, and free play goes on
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.endingShown()), { timeout: 20_000 }).toBe(true);
  expect(await run(page, 'return sim.paused;')).toBe(true);
  for (let i = 0; i < 12 && (await page.evaluate(() => window.__MY_FARM__!.endingShown())); i++) {
    await page.keyboard.press('Space');
    await page.waitForTimeout(700);
  }
  await expect.poll(() => run(page, 'return sim.state.heart.ending;'), { timeout: 15_000 }).toBe('done');
  expect(await run(page, 'return sim.paused;')).toBe(false);
  await expect.poll(() => notice(page), { timeout: 10_000 }).toContain('complete');

  // ------------------------------------------------ a third save: the story stays complete, the ending does not play again
  await sleepAndReload(page, 4);
  expect(await run(page, 'return sim.state.heart.ending;')).toBe('done');
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => window.__MY_FARM__!.endingShown())).toBe(false);
  expect(errors).toEqual([]);
});
