import { expect, test, type Page } from '@playwright/test';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new&seed=777');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);

/** Page coordinates of a world point (the canvas is scaled to fit the viewport). */
async function screenOf(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('canvas').boundingBox())!;
  const s = await page.evaluate(([wx, wy]) => window.__MY_FARM__!.worldToScreen(wx!, wy!), [x, y]);
  return { x: box.x + (s!.x * box.width) / 512, y: box.y + (s!.y * box.height) / 288 };
}

test('v0.4 stage 1: craft a club, fight a boar in the Codru, roll away and take a hit', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  await startGame(page, errors);

  // (after the new-game hint about tasks)
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).not.toBe('');
  // a club from six wood, picked on the hotbar: the hint tells how to fight
  await run(page, 'sim.dispatch({ type: "debugGiveItems", items: [{ item: "item.wood", count: 6 }] });');
  expect(await run(page, 'return sim.dispatch({ type: "craft", recipe: "recipe.club" }).ok;')).toBe(true);
  const slot = await run<number>(page, 'return sim.state.inventory.slots.findIndex((s) => s?.item === "weapon.club");');
  expect(slot).toBeGreaterThanOrEqual(0);
  await run(page, 'sim.dispatch({ type: "selectSlot", index: arg });', slot);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('Space');
  expect(await run(page, 'return [sim.state.health.current, sim.state.health.max];')).toEqual([10, 10]);

  // into the Codru, with a boar right ahead
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  expect(await run(page, 'return sim.dispatch({ type: "debugSpawnEnemy", enemy: "enemy.boar", dx: 22, dy: 0 }).ok;')).toBe(true);

  // left click toward the boar until it falls; the farmer stays at its side
  const killed = await run<boolean>(page, 'window.__killed = false; sim.events.on("enemyKilled", () => (window.__killed = true)); return true;');
  expect(killed).toBe(true);
  for (let i = 0; i < 100; i++) {
    const boar = await run<{ x: number; y: number } | null>(page, 'const e = sim.state.enemies.actors.find((a) => a.type === "enemy.boar" && a.mode !== "dead"); return e ? { x: e.x, y: e.y } : null;');
    if (!boar) break;
    await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x - 20, y: arg.y }); sim.state.health.current = sim.state.health.max;', boar);
    const at = await screenOf(page, boar.x, boar.y - 8);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(420);
  }
  expect(await page.evaluate(() => (window as unknown as { __killed: boolean }).__killed)).toBe(true);
  // it dropped meat or a tusk on the ground
  expect(await run(page, 'return sim.state.inventory.ground.some((g) => g.item === "food.boar-meat" || g.item === "product.boar-tusk") || sim.state.inventory.slots.some((s) => s?.item === "food.boar-meat");')).toBe(true);

  // Space with a weapon rolls
  await run(page, 'sim.state.combat.dodgeCooldown = 0;');
  await page.keyboard.press('Space');
  await expect.poll(() => run(page, 'return sim.state.combat.dodge !== null || sim.state.health.invulnerable > 0;')).toBe(true);

  // a second boar charges: the hearts go down
  await page.waitForTimeout(800);
  // (it is already charging, right beside him: no tree between them can stop it)
  await run(page, 'sim.state.health.invulnerable = 0; sim.dispatch({ type: "debugSpawnEnemy", enemy: "enemy.boar", dx: -10, dy: 0 }); const e = sim.state.enemies.actors[sim.state.enemies.actors.length - 1]; Object.assign(e, { x: sim.state.player.x - 6, y: sim.state.player.y, mode: "attack", dir: { x: 1, y: 0 }, timer: 0.6, attackIx: -1 });');
  await expect.poll(() => run(page, 'return sim.state.health.current;'), { timeout: 10_000 }).toBeLessThan(10);

  expect(errors).toEqual([]);
});

test('v0.4 stage 1: wasps from a stirred nest knock the farmer out; he wakes at home the next morning', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  await startGame(page, errors);
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  // the nests are hung in the forest on the first tick
  await expect.poll(() => run(page, 'return sim.state.world.maps["map.codru"].objects.filter((o) => o.type === "object.wasp-nest").length;')).toBeGreaterThan(0);
  expect(await run(page, 'return sim.state.time.day;')).toBe(1);

  // walk up to a nest with one heart left
  await run(page, 'window.__stirred = 0; sim.events.on("nestStirred", (e) => (window.__stirred += e.count));');
  await run(page, 'sim.dispatch({ type: "debugSetHealth", value: 2 }); const n = sim.state.world.maps["map.codru"].objects.find((o) => o.type === "object.wasp-nest"); sim.dispatch({ type: "debugTeleport", x: n.x - 20, y: n.y + 4 });');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stirred: number }).__stirred)).toBeGreaterThanOrEqual(3);

  // the wasps sting until he faints: the next day starts at home with half his hearts
  await expect.poll(() => run(page, 'return sim.state.time.day;'), { timeout: 20_000 }).toBe(2);
  expect(await run(page, 'return sim.state.player.mapId;')).toBe('map.farm');
  expect(await run(page, 'return sim.state.health.current;')).toBe(5);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('lat');
  expect(errors).toEqual([]);
});
