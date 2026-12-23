import { expect, test, type Page } from '@playwright/test';
import { gameToPage, tileToPage } from './world';

async function startGame(page: Page, errors: string[], query = ''): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`/?lang=en&start=new&seed=777${query}`);
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
}

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);
const panel = (page: Page) => page.evaluate(() => window.__MY_FARM__!.introPanel());
const card = (page: Page) => page.evaluate(() => window.__MY_FARM__!.tutorialCard());
const phase = (page: Page) => page.evaluate(() => window.__MY_FARM__!.fishingPhase());

async function clickUi(page: Page, name: string): Promise<void> {
  await expect.poll(() => page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name)).not.toBeNull();
  const p = (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name))!;
  const at = await gameToPage(page, p.x, p.y);
  await page.mouse.click(at.x, at.y);
}

test('v0.4 onboarding: the opening story turns page by page, the letter opens, the first tip shows; the Guide opens with H', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  // the story holds the game until it is read
  await expect.poll(() => panel(page)).toBe('night');
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(true);
  await clickUi(page, 'intro.next');
  await expect.poll(() => panel(page)).toBe('empty');
  await page.keyboard.press('Space');
  await expect.poll(() => panel(page)).toBe('grandfather');
  await page.keyboard.press('Enter');
  await expect.poll(() => panel(page)).toBe('letter');
  await page.keyboard.press('Space');
  await expect.poll(() => panel(page)).toBe('arrival');
  await page.keyboard.press('Space');
  await expect.poll(() => panel(page)).toBeNull();
  expect(await run<string>(page, 'return sim.state.onboarding.intro;')).toBe('seen');
  // grandfather's letter opens in the journal; closing it, the first-day card points at the tasks
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.journalPage())).toBe('page.leaving');
  await page.keyboard.press('Escape');
  await expect.poll(() => card(page)).toEqual({ tutorial: 'tutorial.first-day', step: 'tasks', ticked: ['letter'] });
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(false);

  // the Guide: H opens it on its first topic, a tab turns to another, the arrow keys too, H closes it
  await page.keyboard.press('h');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.guideTopic())).toBe('tasks');
  expect(await card(page)).toBeNull();
  await clickUi(page, 'guide.controls');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.guideTopic())).toBe('controls');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.guideTopic())).toBe('tasks');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.guideTopic())).toBe('books');
  await page.keyboard.press('h');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.guideTopic())).toBeNull();
  // and from the pause menu
  await page.keyboard.press('Escape');
  await clickUi(page, 'pause.guide');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.guideTopic())).not.toBeNull();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.guideTopic())).toBeNull();
  expect(await run<boolean>(page, 'return sim.paused;')).toBe(false);
  expect(errors).toEqual([]);
});

test('v0.4 onboarding: Esc skips the story; the fishing tutorial follows a cast and a catch', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  await expect.poll(() => panel(page)).toBe('night');
  await page.keyboard.press('Escape');
  await expect.poll(() => panel(page)).toBeNull();
  expect(await run<string>(page, 'return sim.state.onboarding.intro;')).toBe('seen');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.journalPage())).toBe('page.leaving');
  await page.keyboard.press('Escape');
  await expect.poll(() => card(page)).not.toBeNull();
  // "Skip" on the card ends the first-day tip
  await clickUi(page, 'tutorial.skip');
  await expect.poll(() => card(page)).toBeNull();
  expect(await run<string>(page, 'return sim.state.onboarding.tutorials["tutorial.first-day"].status;')).toBe('skipped');

  // by the pond with the rod: the fishing card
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
  await expect.poll(() => card(page)).toEqual({ tutorial: 'tutorial.fishing', step: 'cast', ticked: [] });
  const water = await tileToPage(page, spot!.x, spot!.y + 2);
  await page.mouse.move(water.x, water.y);
  await page.mouse.click(water.x, water.y);
  await expect.poll(() => phase(page)).toBe('waiting');
  await expect.poll(() => card(page)).toEqual({ tutorial: 'tutorial.fishing', step: 'strike', ticked: ['cast'] });
  // strike on the bite, then a bar as tall as the meter so the fish cannot get away
  await run(page, 'sim.content.fishing.rules.junkChance = 0; sim.state.fishing.action.waitFor = 0;');
  await expect.poll(() => phase(page)).toBe('bite');
  await page.mouse.down();
  await expect.poll(() => phase(page)).toBe('reeling');
  await page.mouse.up();
  await expect.poll(() => card(page)).toEqual({ tutorial: 'tutorial.fishing', step: 'reel', ticked: ['cast', 'strike'] });
  await run(page, 'sim.state.fishing.action.reel.barSize = 0.99; sim.state.fishing.action.reel.bar = 0;');
  await expect.poll(() => phase(page), { timeout: 10_000 }).toBeNull();
  await expect.poll(() => card(page)).toEqual({ tutorial: 'tutorial.fishing', step: 'tip', ticked: ['cast', 'strike', 'reel'] });
  expect(errors).toEqual([]);
});

test('v0.4 onboarding: ?intro=0 starts without the story or the first-day tip', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors, '&intro=0');
  expect(await panel(page)).toBeNull();
  expect(await run<string>(page, 'return sim.state.onboarding.intro;')).toBe('seen');
  expect(await card(page)).toBeNull();
  expect(errors).toEqual([]);
});
