import { expect, test, type Page } from '@playwright/test';
import { tileToPage } from './world';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new&seed=777');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);

async function screenOf(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('canvas').boundingBox())!;
  const s = await page.evaluate(([wx, wy]) => window.__MY_FARM__!.worldToScreen(wx!, wy!), [x, y]);
  return { x: box.x + (s!.x * box.width) / 512, y: box.y + (s!.y * box.height) / 288 };
}

/** The first object of a type on a map. */
const objectOf = (page: Page, mapId: string, type: string) =>
  run<{ id: number; x: number; y: number } | null>(page, 'const o = sim.state.world.maps[arg.mapId].objects.find((q) => q.type === arg.type); return o ? { id: o.id, x: o.x, y: o.y } : null;', { mapId, type });

const select = (page: Page, item: string) => run(page, 'const i = sim.state.inventory.slots.findIndex((s) => s?.item === arg); sim.dispatch({ type: "selectSlot", index: i });', item);

test('v0.4 stage 5: break the rock fall, go down into the deep cave and calm Vâlva Băilor', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  await startGame(page, errors);

  // the cave under the Codru, with a lantern, the iron pickaxe and a sword
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.cave" }); sim.dispatch({ type: "debugUndergroundKit" }); sim.state.time.timeScale = 0;');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.cave');
  await expect.poll(() => run(page, 'return sim.state.inventory.slots.some((s) => s?.item === "tool.pickaxe-iron");')).toBe(true);

  // the rock fall: the iron pickaxe breaks it, swing by swing
  const rock = (await objectOf(page, 'map.cave', 'object.rock-fall'))!;
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x - 8, y: arg.y + 12 }); sim.state.player.facing = "up";', rock);
  await select(page, 'tool.pickaxe-iron');
  const rt = { x: Math.floor((rock.x - 8) / 16), y: Math.floor((rock.y - 1) / 16) };
  for (let i = 0; i < 8 && (await objectOf(page, 'map.cave', 'object.rock-fall')); i++) {
    const at = await tileToPage(page, rt.x, rt.y);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.waitForTimeout(60);
    await page.mouse.up();
    await page.waitForTimeout(650);
  }
  await expect.poll(() => objectOf(page, 'map.cave', 'object.rock-fall')).toBeNull();

  // the hole beyond it: right click, and down into the pitch dark (the lantern lights the way)
  const hole = (await objectOf(page, 'map.cave', 'object.deep-hole'))!;
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x, y: arg.y - 18 }); sim.state.player.facing = "down";', hole);
  const ht = await tileToPage(page, Math.floor(hole.x / 16), Math.floor((hole.y - 1) / 16));
  await page.mouse.move(ht.x, ht.y);
  await page.mouse.click(ht.x, ht.y, { button: 'right' });
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.cave-deep');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('Peștera adâncă');

  // on the lake shore: Vâlva rises, the fight is on
  await select(page, 'weapon.sword-iron');
  expect(await run(page, 'return sim.dispatch({ type: "debugGoToPlace", place: "site.valva" }).ok;')).toBe(true);
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: sim.state.player.x, y: sim.state.player.y + 16 * 5 });');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bossBar()?.enemy ?? null), { timeout: 10_000 }).toBe('enemy.valva-bailor');

  // she kneels, worn out: strike
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const v = await run<{ x: number; y: number } | null>(
      page,
      `const e = sim.state.enemies.actors.find((a) => a.type === "enemy.valva-bailor"); sim.state.health.current = sim.state.health.max;
       if (!e || e.mode === "calm" || e.hp <= 0) return null;
       Object.assign(e, { mode: "tired", timer: 9, form: undefined, hp: Math.min(e.hp, 1) });
       sim.dispatch({ type: "debugTeleport", x: e.x - 24, y: e.y + 2 }); sim.state.player.facing = "right";
       return { x: e.x, y: e.y };`,
    );
    if (!v) break;
    const s = await screenOf(page, v.x, v.y - 20);
    await page.mouse.move(s.x, s.y);
    await page.mouse.down();
    await page.waitForTimeout(90);
    await page.mouse.up();
    await page.waitForTimeout(350);
  }
  await expect.poll(() => run(page, 'return sim.state.story.bosses;'), { timeout: 10_000 }).toContain('enemy.valva-bailor');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bossBar())).toBeNull();
  expect(await run(page, 'return sim.state.inventory.slots.some((s) => s?.item === "item.moonstone");')).toBe(true);
  expect(await run(page, 'return sim.state.story.pages;')).toContain('page.valva');
  expect(errors).toEqual([]);
});
