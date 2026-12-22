import { expect, test, type Page } from '@playwright/test';

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?intro=0&start=new');
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true, null, { timeout: 20_000 });
}

/** Where the farmer is on screen (game pixels) and what the camera shows. */
const view = (page: Page) =>
  page.evaluate(() => {
    const h = window.__MY_FARM__!;
    const p = h.sim.state.player;
    const map = h.sim.maps.get(p.mapId);
    const s = h.worldToScreen(p.x, p.y)!;
    const topLeft = h.worldToScreen(0, 0)!;
    return { sx: s.x, sy: s.y, left: -topLeft.x, top: -topLeft.y, mapW: map.width * 16, mapH: map.height * 16 };
  });

const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test('v0.2 camera: follows the farmer across the bigger farm and stops at its edges', async ({ page }) => {
  const errors: string[] = [];
  await startGame(page, errors);
  const start = await view(page);
  expect(start.mapW).toBeGreaterThan(512);
  expect(start.mapH).toBeGreaterThan(288);

  // In the middle of the map the farmer stays at the centre of the screen.
  const mid = { x: Math.floor(start.mapW / 32) * 16 + 8, y: Math.floor(start.mapH / 32) * 16 + 12 };
  let ok = false;
  for (let dx = 0; dx < 8 && !ok; dx++) ok = await page.evaluate(({ x, y }) => window.__MY_FARM__!.sim.dispatch({ type: 'debugTeleport', x, y }).ok, { x: mid.x + dx * 16, y: mid.y });
  expect(ok).toBe(true);
  await frames(page);
  const centre = await view(page);
  expect(Math.abs(centre.sx - 256)).toBeLessThanOrEqual(2);
  expect(Math.abs(centre.sy - 12 - 144)).toBeLessThanOrEqual(2);

  // Walking moves the camera with the farmer.
  await page.keyboard.down('d');
  await page.waitForTimeout(600);
  await page.keyboard.up('d');
  await frames(page);
  const walked = await view(page);
  expect(walked.left).toBeGreaterThan(centre.left);
  expect(Math.abs(walked.sx - 256)).toBeLessThanOrEqual(2);

  // Near a corner the camera stops at the map edge and the farmer moves off-centre.
  const corner = await page.evaluate(() => {
    const sim = window.__MY_FARM__!.sim;
    const map = sim.maps.get('map.farm');
    for (let y = map.height - 3; y > 1; y--)
      for (let x = map.width - 3; x > 1; x--) if (sim.dispatch({ type: 'debugTeleport', x: x * 16 + 8, y: y * 16 + 12 }).ok) return true;
    return false;
  });
  expect(corner).toBe(true);
  await frames(page);
  const edge = await view(page);
  expect(edge.left).toBe(edge.mapW - 512);
  expect(edge.top).toBe(edge.mapH - 288);
  expect(edge.sx).toBeGreaterThan(256);
  expect(errors).toEqual([]);
});
