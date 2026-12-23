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
  await page.locator('canvas').click({ position: { x: 5, y: 5 }, button: 'right' });
}

/** A free grass tile near the farmer (outside every zone), with a walkable tile on its left to stand on. */
async function findField(page: Page): Promise<{ tx: number; ty: number }> {
  const spot = await page.evaluate(() => {
    const sim = window.__MY_FARM__!.sim;
    const map = sim.maps.get(sim.state.player.mapId);
    const free = (x: number, y: number) => {
      const i = y * map.width + x;
      const inZone = map.zones.some((z) => z.width > 0 && x * 16 + 8 >= z.x && x * 16 + 8 < z.x + z.width && y * 16 + 8 >= z.y && y * 16 + 8 < z.y + z.height);
      return !map.blocked[i] && !map.occupant[i] && !map.cover[i] && !map.water[i] && !map.path[i] && !inZone;
    };
    const px = Math.floor(sim.state.player.x / 16);
    const py = Math.floor(sim.state.player.y / 16);
    for (let r = 2; r < 12; r++)
      for (let ty = py - r; ty <= py + r; ty++)
        for (let tx = px - r; tx <= px + r; tx++) {
          if (Math.max(Math.abs(tx - px), Math.abs(ty - py)) !== r || tx < 2 || ty < 1) continue;
          if (free(tx, ty) && free(tx - 1, ty)) return { tx, ty };
        }
    return null;
  });
  expect(spot).not.toBeNull();
  return spot!;
}

const soil = (page: Page, t: { tx: number; ty: number }) =>
  page.evaluate(({ tx, ty }) => window.__MY_FARM__!.sim.state.farming.maps['map.farm']!.soil[`${tx},${ty}`] ?? null, t);

const countOf = (page: Page, item: string) =>
  page.evaluate((id) => window.__MY_FARM__!.sim.state.inventory.slots.reduce((n, s) => n + (s && s.item === id ? s.count : 0), 0), item);

async function standLeftOf(page: Page, t: { tx: number; ty: number }): Promise<void> {
  const ok = await page.evaluate(({ tx, ty }) => window.__MY_FARM__!.sim.dispatch({ type: 'debugTeleport', x: (tx - 1) * 16 + 8, y: ty * 16 + 12 }).ok, t);
  expect(ok).toBe(true);
}

async function clickTile(page: Page, t: { tx: number; ty: number }, button: 'left' | 'right' = 'left'): Promise<void> {
  const at = await tileToPage(page, t.tx, t.ty);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button });
}

async function debugKey(page: Page, key: string): Promise<void> {
  await page.keyboard.press('F3');
  await page.keyboard.press(key);
  await page.keyboard.press('F3');
}

test('farming: till, plant, water every day, harvest a radish', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  const t = await findField(page);
  await standLeftOf(page, t);

  await page.keyboard.press('1'); // hoe
  await clickTile(page, t);
  await expect.poll(() => soil(page, t)).toMatchObject({ crop: null });

  await debugKey(page, '8'); // add seeds
  const seedSlot = await page.evaluate(() => window.__MY_FARM__!.sim.state.inventory.slots.findIndex((s) => s?.item === 'seed.radish'));
  expect(seedSlot).toBeGreaterThanOrEqual(0);
  expect(seedSlot).toBeLessThan(9);
  await page.keyboard.press(String(seedSlot + 1));
  await clickTile(page, t);
  await expect.poll(async () => (await soil(page, t))?.crop?.id).toBe('crop.radish');
  expect(await countOf(page, 'seed.radish')).toBe(9);

  for (let day = 0; day < 4; day++) {
    await standLeftOf(page, t);
    await page.keyboard.press('3'); // watering can
    await clickTile(page, t);
    await expect.poll(async () => (await soil(page, t))?.wet).toBe(true);
    await debugKey(page, '2'); // next day
    await expect.poll(async () => (await soil(page, t))?.crop?.age).toBe(day + 1);
  }
  const water = await page.evaluate(() => window.__MY_FARM__!.sim.state.inventory.slots[2]?.data?.water);
  expect(water).toBe(36);

  await standLeftOf(page, t);
  await clickTile(page, t, 'right');
  await expect.poll(() => countOf(page, 'crop.radish')).toBe(1);
  expect((await soil(page, t))?.crop).toBeNull();
  expect(errors).toEqual([]);
});

test('weather: forced rain waters tilled soil and shows in the HUD', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  expect((await page.evaluate(() => window.__MY_FARM__!.hud())).weather).toBe('Sunny');
  const t = await findField(page);
  await standLeftOf(page, t);
  await page.keyboard.press('1');
  await clickTile(page, t);
  await expect.poll(() => soil(page, t)).toMatchObject({ wet: false });

  await debugKey(page, '9'); // rain
  await expect.poll(async () => (await page.evaluate(() => window.__MY_FARM__!.hud())).weather).toBe('Rain');
  expect((await soil(page, t))?.wet).toBe(true);
  await page.waitForTimeout(400); // let the rain draw a few frames
  await debugKey(page, '0'); // sun
  await expect.poll(async () => (await page.evaluate(() => window.__MY_FARM__!.hud())).weather).toBe('Sunny');
  expect(errors).toEqual([]);
});
