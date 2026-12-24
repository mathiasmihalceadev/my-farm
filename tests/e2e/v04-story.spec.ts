import { expect, test, type Page } from '@playwright/test';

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

test('v0.4 stage 2: read the journal, find a page, cross the swamp with boots and calm the Old Bear', async ({ page }) => {
  test.setTimeout(320_000);
  const errors: string[] = [];
  await startGame(page, errors);

  // the journal opens on grandfather's first page
  await page.keyboard.press('j');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.journalPage())).toBe('page.leaving');
  await page.keyboard.press('j');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.journalPage())).toBe('');
  expect(await run(page, 'return sim.state.story.unread;')).toEqual([]);

  // the hunter's house across the stream: right click it for the boots and a page
  expect(await run(page, 'return sim.dispatch({ type: "debugGoToPlace", place: "site.east-house" }).ok;')).toBe(true);
  await page.waitForTimeout(600);
  const house = await run<{ x: number; y: number }>(page, 'const a = sim.state.places.at["site.east-house"]; const o = sim.state.world.maps[a.mapId].objects.find((q) => q.id === a.objectId); return { x: o.x, y: o.y };');
  const at = await screenOf(page, house.x, house.y - 8);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect.poll(() => run(page, 'return sim.state.story.pages;')).toContain('page.east-house');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice()), { timeout: 8000 }).toContain('J');
  expect(await run(page, 'return sim.state.inventory.slots.some((s) => s?.item === "gear.swamp-boots");')).toBe(true);

  // the swamp: a column of it with nothing solid in the way, walked from its south edge to the north
  const lane = await run<{ x: number; from: number; to: number } | null>(
    page,
    `const m = sim.maps.get('map.codru');
     for (let x = m.width - 12; x > m.width / 2; x--) {
       let bottom = -1, top = -1;
       for (let y = m.height - 20; y > 20; y--) {
         const i = y * m.width + x;
         if (m.swamp[i] && bottom < 0) bottom = y;
         if (bottom >= 0 && !m.swamp[i]) { top = y; break; }
       }
       if (bottom < 0 || top < 0 || bottom - top < 20) continue;
       let clear = true;
       for (let y = top - 2; y <= bottom + 3 && clear; y++) for (const dx of [-1, 0, 1]) if (m.blocked[y * m.width + x + dx]) clear = false;
       if (clear) return { x, from: bottom + 2, to: top - 1 };
     }
     return null;`,
  );
  expect(lane).not.toBeNull();
  await run(page, 'Object.assign(sim.state.player, { x: arg.x * 16 + 8, y: arg.from * 16 + 12, facing: "up" });', lane);
  await page.keyboard.down('w');
  await expect.poll(() => run(page, 'return sim.state.player.y;'), { timeout: 30_000 }).toBeLessThan(lane!.to * 16);
  await page.keyboard.up('w');

  // the Old Bear at his den: strike when he tires
  expect(await run(page, 'return sim.dispatch({ type: "debugGoToPlace", place: "site.bear-den" }).ok;')).toBe(true);
  await run(page, 'sim.dispatch({ type: "debugGiveItems", items: [{ item: "weapon.sword-iron", count: 1 }] }); const i = sim.state.inventory.slots.findIndex((s) => s?.item === "weapon.sword-iron"); sim.dispatch({ type: "selectSlot", index: i }); sim.state.player.y += 16 * 5;');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.bossBar()?.enemy ?? null), { timeout: 10_000 }).toBe('enemy.old-bear');
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const bear = await run<{ x: number; y: number; mode: string; fight: boolean } | null>(page, 'const e = sim.state.enemies.actors.find((a) => a.type === "enemy.old-bear"); sim.state.health.current = sim.state.health.max; return e && e.mode !== "calm" ? { x: e.x, y: e.y, mode: e.mode, fight: !!e.fight } : null;');
    if (!bear) break;
    // the fight ended (he went home whole): step back into his arena
    if (!bear.fight) await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x, y: arg.y + 60 });', bear);
    if (bear.mode !== 'tired') {
      await page.waitForTimeout(250);
      continue;
    }
    await run(page, 'sim.dispatch({ type: "debugTeleport", x: arg.x - 26, y: arg.y + 2 });', bear);
    const s = await screenOf(page, bear.x, bear.y - 14);
    await page.mouse.move(s.x, s.y);
    // hold the button (the sword keeps swinging) while he stays tired
    await page.mouse.down();
    const until = Date.now() + 3000;
    do await page.waitForTimeout(120);
    while (Date.now() < until && (await run<string | null>(page, 'return sim.state.enemies.actors.find((a) => a.type === "enemy.old-bear")?.mode ?? null;')) === 'tired');
    await page.mouse.up();
    await page.waitForTimeout(200);
  }
  await expect.poll(() => run(page, 'return sim.state.story.bosses;'), { timeout: 10_000 }).toEqual(['enemy.old-bear']);
  expect(await page.evaluate(() => window.__MY_FARM__!.bossBar())).toBeNull();
  expect(await run(page, 'return sim.state.story.pages;')).toContain('page.bear');
  expect(await run(page, 'return sim.state.inventory.slots.some((s) => s?.item === "weapon.bow");')).toBe(true);
  expect(errors).toEqual([]);
});
