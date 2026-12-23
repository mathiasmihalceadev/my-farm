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
const phase = (page: Page) => page.evaluate(() => window.__MY_FARM__!.fishingPhase());

async function clickUi(page: Page, name: string): Promise<void> {
  await expect.poll(() => page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name)).not.toBeNull();
  const p = (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name))!;
  const at = await gameToPage(page, p.x, p.y);
  await page.mouse.click(at.x, at.y);
}

test('v0.3 fishing: cast into the farm pond, strike, reel the fish in, then grill it at a campfire', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);

  // A grass tile on the pond's bank with water right below it; stand there with the rod.
  const spot = await run<{ x: number; y: number } | null>(
    page,
    `const m = sim.maps.get("map.farm");
     for (let y = 1; y < m.height - 2; y++) for (let x = 1; x < m.width - 1; x++) {
       const i = y * m.width + x;
       if (m.water[i] || m.blocked[i] || !m.water[i + m.width] || !m.water[i + 2 * m.width]) continue;
       if (sim.dispatch({ type: "debugTeleport", x: x * 16 + 8, y: y * 16 + 12 }).ok) return { x, y };
     }
     return null;`,
  );
  expect(spot).not.toBeNull();
  await run(page, 'sim.state.inventory.slots[0] = { item: "tool.fishing-rod", count: 1 }; sim.state.inventory.selected = 0; sim.state.player.facing = "down";');
  const water = await tileToPage(page, spot!.x, spot!.y + 2);
  await page.mouse.move(water.x, water.y);
  await page.mouse.click(water.x, water.y);
  await expect.poll(() => phase(page)).toBe('waiting');

  // Hurry the bite, then strike while the "!" shows.
  await run(page, 'sim.content.fishing.rules.junkChance = 0; sim.state.fishing.action.waitFor = 0;');
  await expect.poll(() => phase(page)).toBe('bite');
  await page.mouse.down();
  await expect.poll(() => phase(page)).toBe('reeling');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.reelShown())).toBe(true);
  // holding the button lifts the bar
  await expect.poll(() => run<number>(page, 'return sim.state.fishing.action?.reel?.bar ?? 1;')).toBeGreaterThan(0.05);
  await page.mouse.up();
  // a bar as tall as the meter: the fish cannot get away
  await run(page, 'sim.state.fishing.action.reel.barSize = 0.99; sim.state.fishing.action.reel.bar = 0;');
  await expect.poll(() => phase(page), { timeout: 10_000 }).toBeNull();
  const fish = await run<string>(page, 'return Object.keys(sim.state.fishing.records)[0] ?? "";');
  expect(fish).toMatch(/^fish\./);
  expect(await run<boolean>(page, 'return sim.state.inventory.slots.some((s) => s && s.item === arg);', fish)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('cm');

  // A campfire on free ground (not by the pond: water zones stay clear), the farmer just below it.
  const fire = await run<{ x: number; y: number }>(
    page,
    `const m = sim.maps.get("map.farm");
     const clear = (x, y) => { const i = y * m.width + x;
       return !m.blocked[i] && !m.water[i] && !m.occupant[i] && !m.zones.some((z) => ["door", "spawn", "shop", "water", "exit"].includes(z.type) && x * 16 + 8 >= z.x && x * 16 + 8 < z.x + z.width && y * 16 + 8 >= z.y && y * 16 + 8 < z.y + z.height); };
     for (let y = 12; y < m.height - 2; y++) for (let x = 10; x < m.width - 2; x++)
       if (clear(x, y) && clear(x, y + 1) && sim.dispatch({ type: "debugTeleport", x: x * 16 + 8, y: (y + 1) * 16 + 12 }).ok) { sim.state.player.facing = "up"; return { x, y }; }
     return null;`,
  );
  expect(fire).not.toBeNull();
  await run(page, 'sim.state.inventory.slots[1] = { item: "place.campfire", count: 1 }; sim.state.inventory.selected = 1;');
  const fireAt = await tileToPage(page, fire.x, fire.y);
  await page.mouse.move(fireAt.x, fireAt.y);
  await page.mouse.click(fireAt.x, fireAt.y);
  await expect.poll(() => run<string | undefined>(page, 'return sim.state.world.maps["map.farm"].objects.find((o) => o.type.startsWith("object.campfire"))?.type;')).toBe('object.campfire');
  await page.mouse.click(fireAt.x, fireAt.y, { button: 'right' });
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.cookingOpen())).toBe(true);
  expect(await run<string | undefined>(page, 'return sim.state.world.maps["map.farm"].objects.find((o) => o.type.startsWith("object.campfire"))?.type;')).toBe('object.campfire-lit');
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(true);

  await clickUi(page, 'cook.recipe.grilled-fish');
  await expect.poll(() => run<boolean>(page, 'return sim.state.inventory.slots.some((s) => s && s.item === "dish.grilled-fish");')).toBe(true);
  expect(await run<boolean>(page, 'return sim.state.inventory.slots.some((s) => s && s.item === arg);', fish)).toBe(false);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.cookingOpen())).toBe(false);
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(false);
  expect(errors).toEqual([]);
});
