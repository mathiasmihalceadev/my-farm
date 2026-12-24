import { expect, test, type Page } from '@playwright/test';
import { farmPlaces } from './world';

// An iPhone held sideways: 852 x 393 CSS pixels, 3 device pixels each, touch and no mouse.
const PHONE = { viewport: { width: 852, height: 393 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

const run = <T>(page: Page, body: string, arg?: unknown) => page.evaluate(new Function('arg', `const sim = window.__MY_FARM__.sim; ${body}`) as (a: unknown) => T, arg);
const hook = <T>(page: Page, name: string) => page.evaluate((n) => (window.__MY_FARM__ as unknown as Record<string, () => T>)[n]!(), name);
const mode = (page: Page) => page.locator('#touch').getAttribute('data-mode');

async function centre(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const b = (await page.locator(selector).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Presses an on-screen button (the controls answer pointer events: a mouse stands in for the thumb). */
async function press(page: Page, name: string): Promise<void> {
  const c = await centre(page, `#touch [data-name="${name}"]`);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Holds the stick pushed by (dx, dy) CSS px for `ms`. */
async function stick(page: Page, dx: number, dy: number, ms: number, during?: () => Promise<void>): Promise<void> {
  const c = await centre(page, '#touch .base');
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + dx, c.y + dy, { steps: 4 });
  await page.waitForTimeout(ms);
  await during?.();
  await page.mouse.up();
}

test.describe('on a phone', () => {
test.use(PHONE);
test('v0.5 mobile: the game fills a phone sideways and plays by touch (stick, action, bow, menus, sneak)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?lang=en&start=new&seed=777&intro=0');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });

  // sharp and full height: 4 device pixels per game pixel (2048 x 1152), shown at 683 x 384 CSS px
  const canvas = await page.evaluate(() => {
    const c = document.querySelector('canvas')!;
    return { w: c.width, h: c.height, css: Math.round(c.getBoundingClientRect().height) };
  });
  expect(canvas).toEqual({ w: 2048, h: 1152, css: 384 });
  // the controls came on by themselves (a touch screen), with texts naming them
  await expect.poll(() => mode(page)).toBe('world');
  await expect(page.locator('#touch [data-name="use"]')).toBeVisible();

  // walking: the stick moves the farmer; pushed past its ring he runs
  const x0 = await run<number>(page, 'return sim.state.player.x;');
  await stick(page, 45, 0, 700);
  expect(await run<number>(page, 'return sim.state.player.x;')).toBeGreaterThan(x0 + 10);
  await stick(page, 0, 90, 300, async () => {
    expect(await run<boolean>(page, 'return sim.state.player.running;')).toBe(true);
  });
  expect(await run<boolean>(page, 'return sim.state.player.moving;')).toBe(false);

  // sneak toggles crouching
  await press(page, 'sneak');
  await expect.poll(() => run<boolean>(page, 'return !!sim.state.player.sneaking;')).toBe(true);
  await press(page, 'sneak');
  await expect.poll(() => run<boolean>(page, 'return !!sim.state.player.sneaking;')).toBe(false);

  // the action button works the tool on the tile in front: the hoe tills the field
  const { field } = await farmPlaces(page);
  await run(page, 'const t = arg; sim.dispatch({ type: "debugTeleport", x: t.x * 16 + 8, y: t.y * 16 + 4 }); sim.state.player.facing = "down"; const i = sim.state.inventory.slots.findIndex((s) => s && s.item === "tool.hoe"); sim.dispatch({ type: "selectSlot", index: i });', { x: field.tx + 1, y: field.ty + 1 });
  const energy = await run<number>(page, 'return sim.state.energy.current;');
  await press(page, 'use');
  await expect.poll(() => run<number>(page, 'return sim.state.energy.current;')).toBeLessThan(energy);
  // the button shows the held tool
  await expect(page.locator('#touch [data-name="use"] img')).toHaveCount(1);

  // menus: the bag opens and the controls step back to the menu buttons; the cross closes it
  await press(page, 'inventory');
  await expect.poll(() => hook<boolean>(page, 'inventoryOpen')).toBe(true);
  await expect.poll(() => mode(page)).toBe('menu');
  await expect(page.locator('#touch [data-name="use"]')).toBeHidden();
  await expect(page.locator('#touch [data-name="escape"]')).toHaveAttribute('aria-label', 'Close');
  await press(page, 'escape');
  await expect.poll(() => hook<boolean>(page, 'inventoryOpen')).toBe(false);
  await expect.poll(() => mode(page)).toBe('world');
  await press(page, 'map');
  await expect.poll(() => hook<boolean>(page, 'mapOpen')).toBe(true);
  await press(page, 'map');
  await expect.poll(() => hook<boolean>(page, 'mapOpen')).toBe(false);
  await press(page, 'tasks');
  await expect.poll(() => hook<boolean>(page, 'tasksOpen')).toBe(true);
  await press(page, 'tasks');
  await expect.poll(() => hook<boolean>(page, 'tasksOpen')).toBe(false);
  // with nothing open, the menu button pauses
  await press(page, 'escape');
  await expect.poll(() => hook<boolean>(page, 'pauseOpen')).toBe(true);
  await press(page, 'escape');
  await expect.poll(() => hook<boolean>(page, 'pauseOpen')).toBe(false);

  // the bow: hold the action button to draw, drag the thumb to aim, let go to shoot
  await run(page, 'sim.dispatch({ type: "debugGiveItems", items: [{ item: "weapon.bow", count: 1 }, { item: "item.arrow", count: 10 }] }); const i = sim.state.inventory.slots.findIndex((s) => s && s.item === "weapon.bow"); sim.dispatch({ type: "selectSlot", index: i });');
  await expect(page.locator('#touch [data-name="roll"]')).toBeVisible();
  const arrows = await run<number>(page, 'return sim.state.inventory.slots.filter((s) => s && s.item === "item.arrow").reduce((n, s) => n + s.count, 0);');
  const use = await centre(page, '#touch [data-name="use"]');
  await page.mouse.move(use.x, use.y);
  await page.mouse.down();
  await page.mouse.move(use.x - 60, use.y, { steps: 5 });
  await page.waitForTimeout(1000);
  const draw = await run<{ x: number; y: number } | null>(page, 'const d = sim.state.combat.draw; return d ? d.dir : null;');
  expect(draw).not.toBeNull();
  expect(draw!.x).toBeLessThan(-0.9);
  await page.mouse.up();
  await expect.poll(() => run<boolean>(page, 'return !!sim.state.combat.draw;')).toBe(false);
  expect(await run<number>(page, 'return sim.state.inventory.slots.filter((s) => s && s.item === "item.arrow").reduce((n, s) => n + s.count, 0);')).toBe(arrows - 1);

  // held upright, the phone asks to be turned
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(page.locator('#rotate')).toBeVisible();
  await expect(page.locator('#rotate')).toHaveText('Turn your phone sideways');
  await page.setViewportSize({ width: 852, height: 393 });
  await expect(page.locator('#rotate')).toBeHidden();

  expect(errors).toEqual([]);
});
});

test('v0.5 mobile: on a desktop the controls stay away, and ?touch=1 brings them', async ({ page }) => {
  await page.goto('/?lang=en&start=new&seed=777&intro=0');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
  expect(await page.locator('#touch').count()).toBe(0);
  // texts name keys, as before
  expect(await page.evaluate(() => window.__MY_FARM__!.notice())).not.toContain('Tap');
  await page.goto('/?lang=en&start=new&seed=777&intro=0&touch=1');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 30_000 });
  await expect.poll(() => page.locator('#touch').getAttribute('data-mode')).toBe('world');
});
