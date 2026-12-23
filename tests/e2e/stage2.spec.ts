import { expect, test, type Page } from '@playwright/test';
import { tileToPage } from './world';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('./?intro=0&lang=en&seed=7&start=new');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true);
  // Right click to focus: a left click would swing the selected tool.
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

const snapshot = (page: Page) =>
  page.evaluate(() => {
    const s = window.__MY_FARM__!.sim.state;
    const count = (item: string) => s.inventory.slots.reduce((n, x) => n + (x && x.item === item ? x.count : 0), 0);
    return { energy: s.energy.current, wood: count('item.wood'), apples: count('food.apple'), selected: s.inventory.selected, paused: s.pause.length > 0 };
  });

/** Page coordinates of a point given in game pixels (512x288). */
async function toPage(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('canvas').boundingBox())!;
  const zoom = box.width / 512;
  return { x: box.x + x * zoom, y: box.y + y * zoom };
}

test('chop a tree: wood goes into the inventory and energy goes down', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  // Stand left of an oak whose left neighbour tile is walkable.
  const tree = await page.evaluate(() => {
    const sim = window.__MY_FARM__!.sim;
    const map = sim.maps.get(sim.state.player.mapId);
    for (const o of sim.state.world.maps[map.id]!.objects) {
      if (o.type !== 'object.tree-oak') continue;
      const tx = Math.floor(o.x / 16);
      const ty = Math.floor((o.y - 1) / 16);
      if (tx < 2 || map.blocked[ty * map.width + tx - 1]) continue;
      if (sim.dispatch({ type: 'debugTeleport', x: (tx - 1) * 16 + 8, y: ty * 16 + 12 }).ok) return { tx, ty };
    }
    return null;
  });
  expect(tree).not.toBeNull();
  await page.keyboard.press('2'); // axe
  expect((await snapshot(page)).selected).toBe(1);

  const at = await tileToPage(page, tree!.tx, tree!.ty);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down(); // holding the button keeps swinging
  await expect
    .poll(
      () =>
        page.evaluate(({ tx, ty }) => {
          const sim = window.__MY_FARM__!.sim;
          const o = sim.state.world.maps['map.farm']!.objects.find((x) => Math.floor(x.x / 16) === tx && Math.floor((x.y - 1) / 16) === ty);
          return o?.type;
        }, tree!),
      { timeout: 10_000 },
    )
    .toBe('object.stump');
  await page.mouse.up();
  const s = await snapshot(page);
  expect(s.wood).toBeGreaterThanOrEqual(10);
  expect(s.energy).toBeLessThanOrEqual(150 - 20);
  expect(errors).toEqual([]);
});

test('inventory: E opens it and pauses time; drag and drop moves an item', async ({ page }) => {
  await startGame(page, []);
  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.inventoryOpen())).toBe(true);
  expect((await snapshot(page)).paused).toBe(true);

  const from = await page.evaluate(() => window.__MY_FARM__!.slotCenter(1)!);
  const to = await page.evaluate(() => window.__MY_FARM__!.slotCenter(20)!);
  const a = await toPage(page, from.x, from.y);
  const b = await toPage(page, to.x, to.y);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  const slots = await page.evaluate(() => window.__MY_FARM__!.sim.state.inventory.slots.map((s) => s?.item ?? null));
  expect(slots[1]).toBeNull();
  expect(slots[20]).toBe('tool.axe');

  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.inventoryOpen())).toBe(false);
  expect((await snapshot(page)).paused).toBe(false);
});

test('no energy: tools refuse with a notice; eating an apple restores energy', async ({ page }) => {
  await startGame(page, []);
  await page.keyboard.press('F3');
  await page.keyboard.press('6'); // add items (apples in slot 6)
  await page.keyboard.press('7'); // energy: empty
  await page.keyboard.press('F3');
  await expect.poll(async () => (await snapshot(page)).energy).toBe(0);
  expect((await snapshot(page)).apples).toBe(10);

  await page.keyboard.press('2');
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__MY_FARM__!.notice())).toContain('too tired');

  await page.keyboard.press('6');
  const at = await toPage(page, 256, 200);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect.poll(async () => (await snapshot(page)).energy).toBe(30);
  expect((await snapshot(page)).apples).toBe(9);
});
