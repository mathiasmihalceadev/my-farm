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

test('v0.3 Codru: finds are picked with a right click, nettles sting, and the map shows the explored forest', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  await run(page, 'sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run<string>(page, 'return sim.state.player.mapId;')).toBe('map.codru');

  // A find with free ground below it: stand there and right-click it.
  const find = await run<{ x: number; y: number; type: string } | null>(
    page,
    `const types = new Set(sim.content.biomes.get("biome.codru").forage.entries.map((e) => e.object));
     const m = sim.maps.get("map.codru");
     for (const o of sim.state.world.maps["map.codru"].objects) {
       if (!types.has(o.type)) continue;
       const x = Math.floor(o.x / 16), y = Math.floor((o.y - 1) / 16);
       if (!m.blocked[(y + 1) * m.width + x] && sim.dispatch({ type: "debugTeleport", x: x * 16 + 8, y: (y + 1) * 16 + 12 }).ok) return { x, y, type: o.type };
     }
     return null;`,
  );
  expect(find).not.toBeNull();
  await page.waitForTimeout(300);
  const before = await run<number>(page, 'return sim.state.inventory.slots.filter(Boolean).length;');
  const at = await tileToPage(page, find!.x, find!.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect.poll(() => run<number>(page, 'return sim.state.inventory.slots.filter(Boolean).length;')).toBe(before + 1);
  expect(await run<boolean>(page, `return sim.state.world.maps["map.codru"].objects.some((o) => o.type === arg.type && Math.floor(o.x / 16) === arg.x && Math.floor((o.y - 1) / 16) === arg.y);`, find)).toBe(false);

  // Nettles: stepping onto them costs energy and says so.
  const stung = await run<boolean>(
    page,
    `const n = sim.state.world.maps["map.codru"].objects.find((o) => o.type === "object.nettle");
     const before = sim.state.energy.current;
     sim.dispatch({ type: "debugTeleport", x: n.x, y: n.y - 4 });
     sim.step();
     return sim.state.energy.current < before;`,
  );
  expect(stung).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain(await page.evaluate(() => (window.__MY_FARM__!.lang() === 'ro' ? 'urzic' : 'nettles')));

  // The map: M opens it (the game pauses), M closes it.
  await page.keyboard.press('m');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.mapOpen())).toBe(true);
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(true);
  expect(await run<number>(page, 'return Object.keys(sim.state.exploration.maps).length;')).toBeGreaterThan(0);
  await page.keyboard.press('m');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.mapOpen())).toBe(false);
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(false);
  // Esc closes it too.
  await page.keyboard.press('m');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.mapOpen())).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.mapOpen())).toBe(false);
  expect(errors).toEqual([]);
});
