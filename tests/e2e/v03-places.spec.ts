import { expect, test, type Page } from '@playwright/test';
import { gameToPage, tileToPage } from './world';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new&seed=777');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);

async function clickUi(page: Page, name: string): Promise<void> {
  await expect.poll(() => page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name)).not.toBeNull();
  const p = (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name))!;
  const at = await gameToPage(page, p.x, p.y);
  await page.mouse.click(at.x, at.y);
}

/** Stands on a free tile next to a place's object; returns a tile of the object to right-click. */
async function standBy(page: Page, place: string): Promise<{ x: number; y: number }> {
  return run<{ x: number; y: number }>(
    page,
    `const p = sim.content.places.get(arg); const at = sim.state.places.at[arg];
     const mapId = at ? at.mapId : p.map;
     const o = sim.state.world.maps[mapId].objects.find((x) => at ? x.id === at.objectId : x.type === p.object);
     const m = sim.maps.get(mapId);
     for (let i = 0; i < m.occupant.length; i++) {
       if (m.occupant[i] !== o.id) continue;
       const x = i % m.width, y = Math.floor(i / m.width);
       for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
         const j = (y + dy) * m.width + x + dx;
         if (m.blocked[j] || m.occupant[j]) continue;
         if (sim.dispatch({ type: "debugTeleport", x: (x + dx) * 16 + 8, y: (y + dy) * 16 + 12 }).ok) return { x, y };
       }
     }
     return null;`,
    place,
  );
}

async function rightClick(page: Page, tile: { x: number; y: number }): Promise<void> {
  const at = await tileToPage(page, tile.x, tile.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
}

test('v0.3 places: a wayside cross blesses, the bridge is repaired, the cave is mined and left by its ladder', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run<number>(page, 'return Object.keys(sim.state.places.at).length;')).toBeGreaterThan(5);

  // the cross: a blessing
  await run(page, 'sim.dispatch({ type: "debugSetEnergy", value: 5 });');
  await rightClick(page, await standBy(page, 'site.troita-1'));
  await expect.poll(() => run<number>(page, 'return sim.state.energy.current;')).toBe(await run<number>(page, 'return sim.state.energy.max;'));

  // the bridge: asked, yes, materials taken
  await run(page, 'sim.state.inventory.slots[6] = { item: "item.plank-beech", count: 12 }; sim.state.inventory.slots[7] = { item: "item.fiber", count: 6 };');
  await rightClick(page, await standBy(page, 'site.bridge'));
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.dialogOpen())).toBe(true);
  await clickUi(page, 'place.yes');
  await expect.poll(() => run<string[]>(page, 'return sim.state.places.repaired;')).toEqual(['site.bridge']);

  // the cave: in, break an ore with the pickaxe, out by the ladder
  await rightClick(page, await standBy(page, 'site.cave'));
  await expect.poll(() => run<string>(page, 'return sim.state.player.mapId;')).toBe('map.cave');
  const ore = await run<{ x: number; y: number }>(
    page,
    `const m = sim.maps.get("map.cave");
     for (const o of sim.state.world.maps["map.cave"].objects) {
       if (!o.type.startsWith("object.ore-coal")) continue;
       const x = Math.floor(o.x / 16), y = Math.floor((o.y - 1) / 16);
       if (!m.blocked[(y + 1) * m.width + x] && sim.dispatch({ type: "debugTeleport", x: x * 16 + 8, y: (y + 1) * 16 + 12 }).ok) { sim.state.player.facing = "up"; return { x, y }; }
     }
     return null;`,
  );
  expect(ore).not.toBeNull();
  await run(page, 'sim.state.inventory.slots[0] = { item: "tool.pickaxe-iron", count: 1 }; sim.state.inventory.selected = 0;');
  const at = await tileToPage(page, ore.x, ore.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect.poll(() => run<boolean>(page, 'return sim.state.inventory.slots.some((s) => s && s.item === "item.coal");'), { timeout: 10_000 }).toBe(true);
  await page.mouse.up();
  await rightClick(page, await standBy(page, 'site.cave-exit'));
  await expect.poll(() => run<string>(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  expect(errors).toEqual([]);
});
