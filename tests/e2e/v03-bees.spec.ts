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

async function rightClick(page: Page, tile: { x: number; y: number }): Promise<void> {
  const at = await tileToPage(page, tile.x, tile.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
}

async function leftClick(page: Page, tile: { x: number; y: number }): Promise<void> {
  const at = await tileToPage(page, tile.x, tile.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
}

test('v0.3 bees: a wild swarm caught in the Codru fills a hive at the farm with honey; the encyclopedia opens on B', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);

  // a wild hive in the Codru (a surprise of the morning)
  await run(page, `for (const s of sim.content.surprises.values()) { s.chance = s.id === 'surprise.wild-hive' ? 1 : 0; s.afterRain = s.chance; }
    sim.dispatch({ type: 'debugNextDay' }); sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' }); sim.state.time.minute = 10 * 60;`);
  const wild = await run<{ x: number; y: number }>(
    page,
    `const a = sim.state.surprises.active.find((x) => x.id === 'surprise.wild-hive');
     const o = sim.state.world.maps['map.codru'].objects.find((x) => x.id === a.objectId);
     const x = Math.floor(o.x / 16) - 1, y = Math.floor((o.y - 1) / 16);
     sim.dispatch({ type: 'debugTeleport', x: x * 16 + 8, y: (y + 1) * 16 + 12 }); sim.state.player.facing = 'up';
     return { x, y };`,
  );
  // without a box: honeycomb (the bees sting); with a box: the swarm
  await rightClick(page, wild);
  await expect.poll(() => run<number>(page, `return sim.state.inventory.slots.filter((s) => s?.item === 'item.honeycomb').reduce((n, s) => n + s.count, 0);`)).toBe(2);
  await run(page, `sim.state.inventory.slots[8] = { item: 'item.swarm-box', count: 1 };`);
  await rightClick(page, wild);
  await expect.poll(() => run<boolean>(page, `return sim.state.inventory.slots.some((s) => s?.item === 'item.bee-colony');`)).toBe(true);

  // home: place a hive, give it the colony, three days later honey
  await run(page, `sim.dispatch({ type: 'debugTravel', mapId: 'map.farm' });`);
  const hive = await run<{ x: number; y: number }>(
    page,
    `const map = sim.maps.get('map.farm'); const door = map.zones.find((z) => z.type === 'door');
     const x = Math.floor(door.x / 16) + 4, y = Math.floor(door.y / 16) + 3;
     sim.dispatch({ type: 'debugTeleport', x: x * 16 + 8, y: (y + 1) * 16 + 12 }); sim.state.player.facing = 'up';
     sim.state.inventory.slots[0] = { item: 'place.hive', count: 1 }; sim.state.inventory.selected = 0;
     return { x, y };`,
  );
  await leftClick(page, hive);
  await expect.poll(() => run<string | undefined>(page, `return sim.state.world.maps['map.farm'].objects.find((o) => o.type.startsWith('object.hive'))?.type;`)).toBe('object.hive');
  await run(page, `const i = sim.state.inventory.slots.findIndex((s) => s?.item === 'item.bee-colony'); sim.state.inventory.selected = i < 12 ? i : 0; if (i >= 12) { sim.state.inventory.slots[0] = sim.state.inventory.slots[i]; sim.state.inventory.slots[i] = null; }`);
  await leftClick(page, hive);
  await expect.poll(() => run<string | undefined>(page, `return sim.state.world.maps['map.farm'].objects.find((o) => o.type.startsWith('object.hive'))?.type;`)).toBe('object.hive-bees');
  await run(page, `for (let i = 0; i < 3; i++) sim.dispatch({ type: 'debugNextDay' }); sim.dispatch({ type: 'debugTeleport', x: arg.x * 16 + 8, y: (arg.y + 1) * 16 + 12 }); sim.state.player.facing = 'up';`, hive);
  await expect.poll(() => run<string | undefined>(page, `return sim.state.world.maps['map.farm'].objects.find((o) => o.type.startsWith('object.hive'))?.type;`)).toBe('object.hive-full');
  await rightClick(page, hive);
  await expect.poll(() => run<boolean>(page, `return sim.state.inventory.slots.some((s) => s?.item.startsWith('honey.'));`)).toBe(true);

  // the encyclopedia: the honeycomb is not in it, the animals page is
  await page.keyboard.press('b');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bookOpen())).toBe(true);
  const target = (await page.evaluate(() => window.__MY_FARM__!.uiTarget('book.book.animals')))!;
  const at = await gameToPage(page, target.x, target.y);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press('b');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bookOpen())).toBe(false);
  expect(errors).toEqual([]);
});
