import { expect, test, type Page } from '@playwright/test';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?start=new&seed=777');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);

async function screenOf(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('canvas').boundingBox())!;
  const s = await page.evaluate(([wx, wy]) => window.__MY_FARM__!.worldToScreen(wx!, wy!), [x, y]);
  return { x: box.x + (s!.x * box.width) / 512, y: box.y + (s!.y * box.height) / 288 };
}

test('v0.4 stage 3: sneak up on a hare with the wind in your face and bring it down with the bow', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  await startGame(page, errors);

  // the wind vane shows only where there is game
  expect(await page.evaluate(() => window.__MY_FARM__!.wind())).toBeNull();
  await run(page, 'sim.state.time.minute = 720; sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;')).toBe('map.codru');
  expect(await run(page, 'return sim.dispatch({ type: "debugSetWind", from: 2 }).ok;')).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.wind())).toBe('e');

  // C: crouch and creep
  await page.keyboard.press('c');
  await expect.poll(() => run(page, 'return sim.state.player.sneaking;')).toBe(true);

  // bow, arrows and a grazing hare beside the farmer
  expect(await run(page, 'return sim.dispatch({ type: "debugHunt" }).ok;')).toBe(true);
  const slot = await run<number>(page, 'return sim.state.inventory.slots.findIndex((s) => s?.item === "weapon.bow");');
  expect(slot).toBeGreaterThanOrEqual(0);
  await run(page, 'sim.dispatch({ type: "selectSlot", index: arg });', slot);
  // every notice shown from here on (the encyclopedia hint for a first hare can follow the kill)
  await page.evaluate(() => {
    const seen = new Set<string>();
    (window as unknown as { __notices: Set<string> }).__notices = seen;
    setInterval(() => seen.add(window.__MY_FARM__!.notice()), 100);
  });
  await run(page, 'window.__hunted = null; sim.events.on("animalHunted", (e) => (window.__hunted = e.species));');
  // the hare debugHunt put down (other hares may graze elsewhere on the map)
  const hareId = await run<number>(page, 'return Math.max(...sim.state.wildlife.actors.filter((q) => q.species === "wild.hare").map((q) => q.id));');

  // loose arrows at it until it falls (one should do)
  for (let i = 0; i < 4; i++) {
    const hare = await run<{ x: number; y: number; mode: string } | null>(
      page,
      'const a = sim.state.wildlife.actors.find((q) => q.id === arg); return a ? { x: a.x, y: a.y, mode: a.mode } : null;',
      hareId,
    );
    expect(hare).not.toBeNull();
    if (hare!.mode === 'down') break;
    const at = await screenOf(page, hare!.x, hare!.y - 6);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(700);
  }
  await expect.poll(() => run(page, 'return window.__hunted;'), { timeout: 6000 }).toBe('wild.hare');
  await expect.poll(() => page.evaluate(() => [...(window as unknown as { __notices: Set<string> }).__notices].some((n) => n.includes('Iepure')))).toBe(true);
  const meat = await run<boolean>(page, 'return sim.state.inventory.ground.some((g) => g.item === "food.hare-meat") || sim.state.inventory.slots.some((s) => s?.item === "food.hare-meat");');
  expect(meat).toBe(true);

  expect(errors).toEqual([]);
});
