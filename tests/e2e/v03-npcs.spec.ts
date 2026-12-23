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
const hook = <T>(page: Page, name: string) => page.evaluate((n) => (window.__MY_FARM__ as unknown as Record<string, () => T>)[n]!(), name);

async function clickUi(page: Page, name: string): Promise<void> {
  await expect.poll(() => page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name)).not.toBeNull();
  const p = (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name))!;
  const at = await gameToPage(page, p.x, p.y);
  await page.mouse.click(at.x, at.y);
}

/** Stands next to someone and right-clicks them. */
async function talkTo(page: Page, npc: string): Promise<void> {
  const tile = await run<{ x: number; y: number }>(
    page,
    `const a = sim.state.npcs.actors[arg]; const m = sim.maps.get(a.mapId);
     const tx = Math.floor(a.x / 16), ty = Math.floor((a.y - 0.001) / 16);
     for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
       if (m.blocked[(ty + dy) * m.width + tx + dx]) continue;
       if (sim.dispatch({ type: "debugTeleport", x: (tx + dx) * 16 + 8, y: (ty + dy) * 16 + 12 }).ok) break;
     }
     // hold still while we click
     a.wait = 99; a.target = null;
     return { x: tx, y: ty };`,
    npc,
  );
  const at = await tileToPage(page, tile.x, tile.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect.poll(() => hook<boolean>(page, 'talkOpen')).toBe(true);
}

test('v0.3 people: the fisherman offers a quest, the journal tracks it, the worms are handed in for a rod', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  await run(page, 'sim.state.time.minute = 600; sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run<boolean>(page, 'return !!sim.state.npcs.actors["npc.fisherman"];')).toBe(true);

  await talkTo(page, 'npc.fisherman');
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(true);
  const offer = await hook<string>(page, 'talkText');
  expect(offer.length).toBeGreaterThan(20);
  await clickUi(page, 'dialog.text'); // finish typing the line
  await clickUi(page, 'dialog.option.0'); // accept
  await expect.poll(() => run<boolean>(page, 'return !!sim.state.quests.active["quest.fisherman-worms"];')).toBe(true);
  await expect.poll(() => hook<string>(page, 'talkText')).not.toBe(offer);
  await page.keyboard.press('Escape');
  await expect.poll(() => hook<boolean>(page, 'talkOpen')).toBe(false);
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(false);

  // the journal (T) lists it
  await page.keyboard.press('t');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.tasksOpen())).toBe(true);
  await page.keyboard.press('t');

  // worms in the bag: hand them in
  await run(page, 'sim.state.inventory.slots[6] = { item: "item.bait", count: 5 };');
  await talkTo(page, 'npc.fisherman');
  await clickUi(page, 'dialog.text');
  await clickUi(page, 'dialog.option.0'); // give
  await expect.poll(() => run<string[]>(page, 'return sim.state.quests.done;')).toEqual(['quest.fisherman-worms']);
  expect(await run<boolean>(page, 'return sim.state.inventory.slots.some((s) => s && s.item === "tool.fishing-rod");')).toBe(true);
  await page.keyboard.press('Enter'); // finish the thank-you line
  await page.keyboard.press('Enter'); // goodbye
  await expect.poll(() => hook<boolean>(page, 'talkOpen')).toBe(false);
  expect(errors).toEqual([]);
});
