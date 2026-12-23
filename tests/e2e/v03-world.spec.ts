import { expect, test, type Page } from '@playwright/test';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new&seed=777');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);

/** Median and 95th-percentile frame time (ms) over `frames` animation frames. */
const frameTimes = (page: Page, frames = 150) =>
  page.evaluate(async (n) => {
    const times: number[] = [];
    let last = performance.now();
    await new Promise<void>((done) => {
      let i = 0;
      const tick = (t: number) => {
        times.push(t - last);
        last = t;
        if (++i < n) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    times.sort((a, b) => a - b);
    return { median: times[Math.floor(n / 2)]!, p95: times[Math.floor(n * 0.95)]! };
  }, frames);

test('v0.3 world: the north trail leads from the farm into the generated Codru and back, smoothly', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  // the Codru was generated for this world's seed
  expect(await run(page, 'return [...sim.maps.ids()].sort();')).toEqual(['map.cave', 'map.cave-deep', 'map.codru', 'map.farm']);
  expect(await run(page, 'return sim.state.world.maps["map.codru"].objects.length;')).toBeGreaterThan(5000);

  // walk up the trail off the farm
  await run(page, 'const z = sim.maps.get("map.farm").zones.find((q) => q.name === "trail-north"); sim.dispatch({ type: "debugTeleport", x: z.x + 8, y: z.y + 16 * 3 + 12 });');
  await page.keyboard.down('w');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;'), { timeout: 5_000 }).toBe('map.codru');
  // keep walking into the forest: the ground and trees stream in around the camera
  const walking = await frameTimes(page);
  await page.keyboard.up('w');
  expect(walking.median).toBeLessThan(40);

  // the camera follows inside the bigger map
  const view = await page.evaluate(() => {
    const h = window.__MY_FARM__!;
    const p = h.sim.state.player;
    return h.worldToScreen(p.x, p.y);
  });
  expect(Math.abs(view!.x - 256)).toBeLessThanOrEqual(2);

  // and back down the trail to the farm
  await run(page, 'const z = sim.maps.get("map.codru").zones.find((q) => q.name === "to-farm"); sim.dispatch({ type: "debugTeleport", x: z.x + 8, y: z.y - 16 * 2 + 12 });');
  await page.keyboard.down('s');
  await expect.poll(() => run(page, 'return sim.state.player.mapId;'), { timeout: 5_000 }).toBe('map.farm');
  await page.keyboard.up('s');
  expect(errors).toEqual([]);
});

test('v0.3 world: a tree cut in the Codru stays cut after sleeping, reloading and continuing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?intro=0&lang=en&seed=4242');
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
  const box = (await page.locator('canvas').boundingBox())!;
  const click = async (name: string) => {
    await expect.poll(() => page.evaluate((n) => window.__MY_FARM__?.uiTarget(n) ?? null, name), { timeout: 10_000 }).not.toBeNull();
    const p = (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name))!;
    await page.mouse.click(box.x + (p.x * box.width) / 512, box.y + (p.y * box.height) / 288);
  };
  await click('title.new');
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'game' && window.__MY_FARM__.ready, null, { timeout: 30_000 });

  // In the Codru: chop the nearest tree with the axe.
  const cut = await run<{ x: number; y: number; type: string } | null>(page, `
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    sim.dispatch({ type: 'debugSetEnergy', value: 999 });
    const map = sim.maps.get('map.codru');
    const px = Math.floor(sim.state.player.x / 16), py = Math.floor((sim.state.player.y - 1) / 16);
    const trees = sim.state.world.maps['map.codru'].objects
      .filter((o) => o.type.startsWith('object.tree-'))
      .map((o) => ({ o, x: Math.floor(o.x / 16), y: Math.floor((o.y - 1) / 16) }))
      .filter((t) => !map.blocked[(t.y + 1) * map.width + t.x])
      .sort((a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py));
    const t = trees[0];
    if (!sim.dispatch({ type: 'debugTeleport', x: t.x * 16 + 8, y: (t.y + 2) * 16 - 3 }).ok) return null;
    sim.state.player.facing = 'up';
    sim.state.inventory.selected = sim.state.inventory.slots.findIndex((s) => s?.item === 'tool.axe');
    return { x: t.x, y: t.y, type: t.o.type };`);
  expect(cut).not.toBeNull();
  for (let i = 0; i < 30; i++) {
    const gone = await run<boolean>(page, `const m = sim.maps.get('map.codru'); const id = m.occupant[arg.y * m.width + arg.x]; const o = sim.state.world.maps['map.codru'].objects.find((x) => x.id === id); return !o || o.type !== arg.type;`, cut);
    if (gone) break;
    await run(page, 'if (!sim.state.tools?.action) sim.dispatch({ type: "useItem", tile: { x: arg.x, y: arg.y } });', cut);
    await page.waitForTimeout(150);
  }
  const after = await run<string | null>(page, `const m = sim.maps.get('map.codru'); const id = m.occupant[arg.y * m.width + arg.x]; return sim.state.world.maps['map.codru'].objects.find((x) => x.id === id)?.type ?? null;`, cut);
  expect(after).not.toBe(cut!.type);

  // Home, sleep (autosave), reload, continue.
  await run(page, `
    sim.dispatch({ type: 'debugTravel', mapId: 'map.farm' });
    const d = sim.maps.get('map.farm').zones.find((z) => z.type === 'door');
    sim.dispatch({ type: 'debugTeleport', x: d.x + 8, y: d.y + 16 + 12 });
    sim.state.player.facing = 'up';
    sim.dispatch({ type: 'sleep' });`);
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.lastSavedDay()), { timeout: 10_000 }).toBe(2);
  await page.reload();
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'title');
  await click('title.continue');
  await page.waitForFunction(() => window.__MY_FARM__?.screen === 'game' && window.__MY_FARM__.ready, null, { timeout: 30_000 });
  expect(await run(page, 'return sim.state.seed;')).toBe(4242);
  const reloaded = await run<string | null>(page, `const m = sim.maps.get('map.codru'); const id = m.occupant[arg.y * m.width + arg.x]; return sim.state.world.maps['map.codru'].objects.find((x) => x.id === id)?.type ?? null;`, cut);
  expect(reloaded).toBe(after);
  expect(errors).toEqual([]);
});
