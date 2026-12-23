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

/** Does something until it shows: the check is given a while each time before the action is tried again. */
async function retry(action: () => Promise<void>, check: () => Promise<boolean>, tries = 4): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    await action();
    const until = Date.now() + 3000;
    while (Date.now() < until) {
      if (await check()) return true;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return check();
}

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
     a.wait = 99; a.target = null;
     return { x: tx, y: ty };`,
    npc,
  );
  const at = await tileToPage(page, tile.x, tile.y);
  const opened = await retry(
    async () => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.click(at.x, at.y, { button: 'right' });
    },
    () => hook<boolean>(page, 'talkOpen'),
  );
  expect(opened).toBe(true);
}

/** Clicks the conversation option with this label, clicking through the lines before it. */
async function choose(page: Page, label: string): Promise<void> {
  await expect.poll(() => run<number>(page, 'return (sim.state.npcs.talking?.options ?? []).findIndex((o) => o.label === arg);', label)).toBeGreaterThanOrEqual(0);
  const n = await run<number>(page, 'return sim.state.npcs.talking.options.findIndex((o) => o.label === arg);', label);
  const target = `dialog.option.${n}`;
  const shown = () => page.evaluate((t) => !!window.__MY_FARM__!.uiTarget(t), target);
  // the options show once the line has finished typing; a click on the text finishes it, but a second
  // click on a finished line would close the conversation, so wait a good while before each click
  const ready = await retry(async () => {
    if (!(await shown()) && (await page.evaluate(() => !!window.__MY_FARM__!.uiTarget('dialog.text')))) await clickUi(page, 'dialog.text');
  }, shown);
  expect(ready).toBe(true);
  await clickUi(page, target);
}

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

  // draw (hold the button about a second, into the sweet spot) and let go, until it falls (one should do)
  for (let i = 0; i < 4; i++) {
    const hare = await run<{ x: number; y: number; mode: string } | null>(
      page,
      'const a = sim.state.wildlife.actors.find((q) => q.id === arg); return a ? { x: a.x, y: a.y, mode: a.mode } : null;',
      hareId,
    );
    expect(hare).not.toBeNull();
    if (hare!.mode === 'down') break;
    const at = await screenOf(page, hare!.x, hare!.y - 6);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await expect.poll(() => run(page, 'return !!sim.state.combat.draw;')).toBe(true);
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await page.waitForTimeout(700);
  }
  await expect.poll(() => run(page, 'return window.__hunted;'), { timeout: 6000 }).toBe('wild.hare');
  await expect.poll(() => page.evaluate(() => [...(window as unknown as { __notices: Set<string> }).__notices].some((n) => n.includes('Iepure')))).toBe(true);
  const meat = await run<boolean>(page, 'return sim.state.inventory.ground.some((g) => g.item === "food.hare-meat") || sim.state.inventory.slots.some((s) => s?.item === "food.hare-meat");');
  expect(meat).toBe(true);

  expect(errors).toEqual([]);
});

test('v0.4 stage 3: the fisherman asks for bait by a deadline, the request is accepted, tracked and handed in', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  await startGame(page, errors);
  await run(page, 'sim.state.time.minute = 600; sim.dispatch({ type: "debugTravel", mapId: "map.codru" });');
  await expect.poll(() => run<boolean>(page, 'return !!sim.state.npcs.actors["npc.fisherman"];')).toBe(true);

  // his quests are behind him, so this week's request is what he talks about
  await run(
    page,
    `for (const q of ["quest.fisherman-worms", "quest.fisherman-pike", "quest.fisherman-legend"]) if (!sim.state.quests.done.includes(q)) sim.state.quests.done.push(q);
     sim.dispatch({ type: "debugOfferRequests" });
     const day = sim.state.time.day;
     sim.state.requests.byNpc["npc.fisherman"] = { request: "request.fisherman-bait", status: "offered", offered: day, deadline: day + 4, progress: 0 };`,
  );

  // accept it in the conversation
  await talkTo(page, 'npc.fisherman');
  await choose(page, 'dialog.request.accept');
  await expect.poll(() => run<string>(page, 'return sim.state.requests.byNpc["npc.fisherman"].status;')).toBe('active');
  // accepting may already have closed the conversation; Escape then would open the pause menu
  if (await hook<boolean>(page, 'talkOpen')) await page.keyboard.press('Escape');
  await expect.poll(() => hook<boolean>(page, 'talkOpen')).toBe(false);

  // the Requests panel (T) shows it with the days left
  // a key pressed while the conversation closes can be lost: press again until the panel is open
  expect(
    await retry(
      () => page.keyboard.press('t'),
      () => page.evaluate(() => window.__MY_FARM__!.tasksOpen()),
    ),
  ).toBe(true);
  const row = (await page.evaluate(() => window.__MY_FARM__!.requestRows())).find((r) => r.npc === 'npc.fisherman');
  expect(row).toMatchObject({ request: 'request.fisherman-bait', status: 'active', daysLeft: 5 });
  await page.keyboard.press('t');

  // ten worms in the bag: hand them in for money and a trout
  const before = await run<number>(page, 'return sim.state.economy.money;');
  await run(page, 'sim.state.inventory.slots[6] = { item: "item.bait", count: 10 };');
  await talkTo(page, 'npc.fisherman');
  await choose(page, 'dialog.request.give');
  await expect.poll(() => run<string>(page, 'return sim.state.requests.byNpc["npc.fisherman"].status;')).toBe('done');
  expect(await run<number>(page, 'return sim.state.economy.money;')).toBe(before + 180);
  expect(await run<boolean>(page, 'return sim.state.inventory.slots.some((s) => s?.item === "fish.trout");')).toBe(true);
  expect(await run<boolean>(page, 'return sim.state.inventory.slots.some((s) => s?.item === "item.bait");')).toBe(false);
  expect(errors).toEqual([]);
});
