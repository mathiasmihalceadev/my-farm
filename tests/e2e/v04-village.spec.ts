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

/** The object a place stands for on the Codru map. */
const placeObject = (page: Page, place: string) =>
  run<{ id: number; type: string; x: number; y: number }>(
    page,
    'const a = sim.state.places.at[arg]; const o = sim.state.world.maps[a.mapId].objects.find((q) => q.id === a.objectId); return { id: o.id, type: o.type, x: o.x, y: o.y };',
    place,
  );

/** Stands just below an object and right-clicks its tile. */
async function useObject(page: Page, o: { x: number; y: number }): Promise<void> {
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x, y: arg.y + 14 }); sim.state.player.facing = "up";', o);
  const at = await tileToPage(page, Math.floor(o.x / 16), Math.floor((o.y - 1) / 16));
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
}

test('v0.4 stage 4: bless the lantern, unlock the village at night and lay the Mayor Strigoi to rest', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  await startGame(page, errors);

  // night in the Codru, a lantern and candles in the bag
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  await run(page, 'sim.dispatch({ type: "debugAdvanceTime", minutes: 22 * 60 - sim.state.time.minute }); sim.dispatch({ type: "debugGiveItems", items: [{ item: "tool.lantern", count: 1 }, { item: "item.candle", count: 6 }] });');
  await expect.poll(() => run(page, 'return sim.state.inventory.slots.some((s) => s?.item === "tool.lantern");')).toBe(true);
  expect(await page.evaluate(() => window.__MY_FARM__!.night().moon)).not.toBeNull();

  // the wayside cross at the entry blesses it, and shields the farmer until morning
  await useObject(page, await placeObject(page, 'site.troita-1'));
  await expect.poll(() => run(page, 'return sim.state.inventory.slots.some((s) => s?.item === "gear.lantern-blessed");')).toBe(true);
  expect(await page.evaluate(() => window.__MY_FARM__!.night().shield)).toBe(true);

  // the village gate: locked until the key from the swamp turns in it
  expect(await run(page, 'return sim.dispatch({ type: "debugGoToPlace", place: "site.village-gate" }).ok;')).toBe(true);
  const gate = await placeObject(page, 'site.village-gate');
  expect(gate.type).toBe('object.gate-locked');
  await useObject(page, gate);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('lacăt');
  await run(page, 'sim.dispatch({ type: "debugGiveItems", items: [{ item: "item.swamp-key", count: 1 }] });');
  await useObject(page, gate);
  await expect.poll(async () => (await placeObject(page, 'site.village-gate')).type).toBe('object.gate-unlocked');

  // walk in through the open gate
  await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x, y: arg.y + 20 }); sim.state.player.facing = "up";', gate);
  await page.keyboard.down('w');
  await expect.poll(() => run<number>(page, 'return sim.state.player.y;'), { timeout: 15_000 }).toBeLessThan(gate.y - 40);
  await page.keyboard.up('w');

  // the churchyard: the bell tolls, the Mayor rises, four lamps stand dark
  await run(page, 'sim.dispatch({ type: "debugGiveItems", items: [{ item: "weapon.sword-iron", count: 1 }] }); const i = sim.state.inventory.slots.findIndex((s) => s?.item === "weapon.sword-iron"); sim.dispatch({ type: "selectSlot", index: i });');
  expect(await run(page, 'return sim.dispatch({ type: "debugGoToPlace", place: "site.belfry" }).ok;')).toBe(true);
  await run(page, 'sim.state.player.y += 16 * 4;');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bossBar()?.enemy ?? null), { timeout: 10_000 }).toBe('enemy.strigoi-mayor');
  const lamps = await run<{ x: number; y: number }[]>(page, 'return sim.state.world.maps["map.codru"].objects.filter((o) => o.type === "object.belfry-lamp").map((o) => ({ x: o.x, y: o.y }));');
  expect(lamps).toHaveLength(4);

  // light one lamp with a candle
  await run(page, 'sim.state.enemies.actors.find((a) => a.type === "enemy.strigoi-mayor").mode = "idle";');
  await useObject(page, lamps[0]!);
  await expect
    .poll(() => run<boolean>(page, 'return sim.state.world.maps["map.codru"].objects.some((o) => o.type === "object.belfry-lamp-lit" && o.x === arg.x && o.y === arg.y);', lamps[0]))
    .toBe(true);

  // he kneels, spent, in the lamp's light: strike
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const mayor = await run<{ x: number; y: number; mode: string } | null>(
      page,
      `const e = sim.state.enemies.actors.find((a) => a.type === "enemy.strigoi-mayor"); sim.state.health.current = sim.state.health.max;
       if (!e || e.mode === "calm" || e.hp <= 0) return null;
       Object.assign(e, { x: arg.x + 22, y: arg.y + 18, mode: "tired", timer: 9, hp: Math.min(e.hp, 1) });
       sim.dispatch({ type: "debugTeleport", x: e.x - 24, y: e.y + 2 });
       return { x: e.x, y: e.y, mode: e.mode };`,
      lamps[0],
    );
    if (!mayor) break;
    const s = await screenOf(page, mayor.x, mayor.y - 20);
    await page.mouse.move(s.x, s.y);
    await page.mouse.down();
    await page.waitForTimeout(90);
    await page.mouse.up();
    await page.waitForTimeout(350);
  }
  await expect.poll(() => run(page, 'return sim.state.story.bosses;'), { timeout: 10_000 }).toContain('enemy.strigoi-mayor');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bossBar())).toBeNull();
  expect(await run(page, 'return sim.state.inventory.slots.some((s) => s?.item === "item.belltower-key");')).toBe(true);
  expect(await run(page, 'return sim.state.story.pages;')).toContain('page.mayor');
  expect(errors).toEqual([]);
});
