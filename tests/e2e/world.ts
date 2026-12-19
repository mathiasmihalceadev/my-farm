import type { Page } from '@playwright/test';

/** Page position of a game pixel (the canvas is the 512×288 game scaled by an integer). */
export async function gameToPage(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('canvas').boundingBox())!;
  const zoom = box.width / 512;
  return { x: box.x + x * zoom, y: box.y + y * zoom };
}

/** Page position of the centre of a map tile, wherever the camera is (it follows the farmer). */
export async function tileToPage(page: Page, tx: number, ty: number): Promise<{ x: number; y: number }> {
  // let the camera catch up with a teleport: it follows on the next rendered frame
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const p = await page.evaluate(({ x, y }) => window.__MY_FARM__!.worldToScreen(x, y), { x: tx * 16 + 8, y: ty * 16 + 8 });
  if (!p) throw new Error('no game running');
  return gameToPage(page, p.x, p.y);
}

/**
 * Landmarks of the farm read from its zones and objects, so tests survive the farm growing:
 * `cart` the cart tile facing the shop zone, `atCart` the path tile below; `atDoor` the tile in front of
 * the door; `field` the field zone (tiles); `appleTree` the westmost authored apple tree.
 */
export async function farmPlaces(page: Page) {
  return page.evaluate(() => {
    const map = window.__MY_FARM__!.sim.maps.get('map.farm');
    const z = (type: string) => map.zones.find((o) => o.type === type)!;
    const shop = z('shop');
    const door = z('door');
    const field = z('field');
    const apple = map.objects.filter((o) => o.type === 'object.tree-apple').sort((a, b) => a.x - b.x)[0]!;
    const cart = { tx: shop.x / 16 + 1, ty: shop.y / 16 };
    return {
      cart,
      atCart: { tx: cart.tx, ty: cart.ty + 1 },
      atDoor: { tx: door.x / 16, ty: door.y / 16 + 1 },
      field: { tx: field.x / 16, ty: field.y / 16, w: field.width / 16, h: field.height / 16 },
      appleTree: { tx: Math.floor(apple.x / 16), ty: Math.floor((apple.y - 1) / 16) },
    };
  });
}

/** Turns the cart's buy list to the page that shows `item` (the list has more than one page from v0.2). */
export async function showShopItem(page: Page, item: string): Promise<void> {
  for (let i = 0; i < 6; i++) {
    if (await page.evaluate((n) => window.__MY_FARM__!.uiTarget(`shop.buy.${n}`), item)) return;
    const next = await page.evaluate(() => window.__MY_FARM__!.uiTarget('shop.page.next'));
    if (!next) break;
    const at = await gameToPage(page, next.x, next.y);
    await page.mouse.click(at.x, at.y);
  }
  throw new Error(`${item} is not in the shop`);
}

/** Turns the inventory's crafting tab to the page that shows a recipe (the tab has pages from v0.2). */
export async function showRecipe(page: Page, recipe: string): Promise<void> {
  for (let i = 0; i < 8; i++) {
    if (await page.evaluate((r) => window.__MY_FARM__!.uiTarget(`craft.${r}`), recipe)) return;
    const next = await page.evaluate(() => window.__MY_FARM__!.uiTarget('craft.page.next'));
    if (!next) break;
    const at = await gameToPage(page, next.x, next.y);
    await page.mouse.click(at.x, at.y);
  }
  throw new Error(`${recipe} is not in the crafting tab`);
}
