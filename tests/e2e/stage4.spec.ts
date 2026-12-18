import { expect, test, type Page } from "@playwright/test";
import { farmPlaces, tileToPage } from "./world";

async function startGame(page: Page, errors: string[]): Promise<void> {
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
  });
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("./?lang=en&seed=7&start=new");
  await page.waitForFunction(() => window.__MY_FARM__?.ready === true);
  await page
    .locator("canvas")
    .click({ position: { x: 5, y: 5 }, button: "right" });
}

async function toPage(
  page: Page,
  x: number,
  y: number,
): Promise<{ x: number; y: number }> {
  const box = (await page.locator("canvas").boundingBox())!;
  const zoom = box.width / 512;
  return { x: box.x + x * zoom, y: box.y + y * zoom };
}

type Tile = { tx: number; ty: number };

async function clickTile(
  page: Page,
  t: Tile,
  button: "left" | "right" = "left",
): Promise<void> {
  const at = await tileToPage(page, t.tx, t.ty);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button });
}

/** Clicks a named UI area (see GameHook.uiTarget). */
async function clickUi(
  page: Page,
  name: string,
  opts: { button?: "left" | "right"; shift?: boolean } = {},
): Promise<void> {
  const p = await page.evaluate((n) => window.__MY_FARM__!.uiTarget(n), name);
  expect(p, `ui target ${name}`).not.toBeNull();
  const at = await toPage(page, p!.x, p!.y);
  await page.mouse.move(at.x, at.y);
  if (opts.shift) await page.keyboard.down("Shift");
  await page.mouse.click(at.x, at.y, { button: opts.button ?? "left" });
  if (opts.shift) await page.keyboard.up("Shift");
}

async function debugKey(page: Page, key: string): Promise<void> {
  await page.keyboard.press("F3");
  await page.keyboard.press(key);
  await page.keyboard.press("F3");
}

async function teleport(page: Page, t: Tile): Promise<void> {
  const ok = await page.evaluate(
    ({ tx, ty }) =>
      window.__MY_FARM__!.sim.dispatch({
        type: "debugTeleport",
        x: tx * 16 + 8,
        y: ty * 16 + 12,
      }).ok,
    t,
  );
  expect(ok).toBe(true);
}

const countOf = (page: Page, item: string) =>
  page.evaluate(
    (id) =>
      window.__MY_FARM__!.sim.state.inventory.slots.reduce(
        (n, s) => n + (s && s.item === id ? s.count : 0),
        0,
      ),
    item,
  );
const slotOf = (page: Page, item: string) =>
  page.evaluate(
    (id) =>
      window.__MY_FARM__!.sim.state.inventory.slots.findIndex(
        (s) => s?.item === id,
      ),
    item,
  );
const money = (page: Page) =>
  page.evaluate(() => window.__MY_FARM__!.sim.state.economy.money);
const objectOn = (page: Page, t: Tile) =>
  page.evaluate(({ tx, ty }) => {
    const sim = window.__MY_FARM__!.sim;
    const map = sim.maps.get("map.farm");
    const id = map.occupant[ty * map.width + tx];
    return (
      sim.state.world.maps["map.farm"]!.objects.find((o) => o.id === id) ?? null
    );
  }, t);

/** A row of `n` free grass tiles in the field with free tiles above it (to stand on and build). */
async function findRow(page: Page, n: number): Promise<Tile> {
  const spot = await page.evaluate((len) => {
    const sim = window.__MY_FARM__!.sim;
    const map = sim.maps.get("map.farm");
    const free = (x: number, y: number) => {
      const i = y * map.width + x;
      const inZone = map.zones.some(
        (z) =>
          z.type !== "field" &&
          z.width > 0 &&
          x * 16 + 8 >= z.x &&
          x * 16 + 8 < z.x + z.width &&
          y * 16 + 8 >= z.y &&
          y * 16 + 8 < z.y + z.height,
      );
      return (
        !map.blocked[i] &&
        !map.occupant[i] &&
        !map.cover[i] &&
        !map.water[i] &&
        !map.path[i] &&
        !map.floor[i] &&
        !inZone
      );
    };
    const f = map.zones.find((z) => z.type === "field")!;
    for (let ty = f.y / 16 + 1; ty < (f.y + f.height) / 16; ty++)
      for (let tx = f.x / 16; tx < (f.x + f.width) / 16 - len; tx++) {
        let ok = true;
        for (let k = 0; k < len; k++)
          ok &&= free(tx + k, ty) && free(tx + k, ty - 1);
        if (ok) return { tx, ty };
      }
    return null;
  }, n);
  expect(spot).not.toBeNull();
  return spot!;
}

async function selectItem(page: Page, item: string): Promise<void> {
  const slot = await slotOf(page, item);
  expect(slot).toBeGreaterThanOrEqual(0);
  expect(slot).toBeLessThan(10);
  await page.keyboard.press(String((slot + 1) % 10));
}

test("fruit: pick apples, sell them at the cart, buy a blackberry cutting and plant it", async ({
  page,
}) => {
  const errors: string[] = [];
  await startGame(page, errors);
  expect(await money(page)).toBe(500);
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.money()))
    .toBe("500");

  // The westmost apple tree: three days of growth give one apple.
  const places = await farmPlaces(page);
  const tree = places.appleTree;
  for (let i = 0; i < 3; i++) await debugKey(page, "Shift+3");
  expect((await objectOn(page, tree))?.fruit).toBe(1);
  await teleport(page, { tx: tree.tx - 1, ty: tree.ty });
  await clickTile(page, tree, "right");
  await expect.poll(() => countOf(page, "food.apple")).toBe(1);

  // Before 9:00 the cart is closed.
  const cart = places.cart;
  await teleport(page, places.atCart);
  await clickTile(page, cart, "right");
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.notice()))
    .toContain("closed");
  expect(await page.evaluate(() => window.__MY_FARM__!.shopOpen())).toBe(false);

  for (let i = 0; i < 3; i++) await debugKey(page, "1"); // +1 hour, to 9:00
  await clickTile(page, cart, "right");
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.shopOpen()))
    .toBe(true);
  const clock = await page.evaluate(() => window.__MY_FARM__!.hud().clock);
  expect(await page.evaluate(() => window.__MY_FARM__!.sim.paused)).toBe(true);

  await clickUi(page, "shop.tab.sell");
  await clickUi(page, `shop.slot.${await slotOf(page, "food.apple")}`);
  await expect.poll(() => money(page)).toBe(550);
  expect(await countOf(page, "food.apple")).toBe(0);

  await clickUi(page, "shop.tab.buy");
  await clickUi(page, "shop.buy.sapling.blackberry");
  await expect.poll(() => money(page)).toBe(350);
  expect(await countOf(page, "sapling.blackberry")).toBe(1);
  await clickUi(page, "shop.buy.sapling.apple");
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.notice()))
    .toContain("enough coins");
  expect(await money(page)).toBe(350);
  expect(await page.evaluate(() => window.__MY_FARM__!.hud().clock)).toBe(
    clock,
  );

  await page.keyboard.press("Escape");
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.shopOpen()))
    .toBe(false);
  expect(await page.evaluate(() => window.__MY_FARM__!.sim.paused)).toBe(false);

  // Plant the cutting in the field.
  const spot = await findRow(page, 1);
  await teleport(page, { tx: spot.tx, ty: spot.ty - 1 });
  await selectItem(page, "sapling.blackberry");
  await clickTile(page, spot);
  await expect
    .poll(async () => (await objectOn(page, spot))?.type)
    .toBe("object.bush-blackberry-stage-0");
  expect(await countOf(page, "sapling.blackberry")).toBe(0);
  expect(errors).toEqual([]);
});

test("building: craft fences and a chest, place them, store items, pick them back up", async ({
  page,
}) => {
  const errors: string[] = [];
  await startGame(page, errors);
  await page.evaluate(() =>
    window.__MY_FARM__!.sim.dispatch({
      type: "debugGiveItems",
      items: [
        { item: "item.wood", count: 60 },
        { item: "item.fiber", count: 4 },
        { item: "item.stone", count: 3 },
      ],
    }),
  );

  await page.keyboard.press("e");
  await clickUi(page, "inventory.tab.crafting");
  await clickUi(page, "craft.recipe.fence-wattle");
  await clickUi(page, "craft.recipe.fence-wattle");
  await clickUi(page, "craft.recipe.chest");
  await clickUi(page, "craft.recipe.path-stone");
  await expect.poll(() => countOf(page, "place.fence-wattle")).toBe(2);
  expect(await countOf(page, "place.chest")).toBe(1);
  expect(await countOf(page, "place.path-stone")).toBe(1);
  expect(await countOf(page, "item.wood")).toBe(6);
  expect(await countOf(page, "item.fiber")).toBe(2);
  await clickUi(page, "craft.recipe.chest"); // not enough wood: nothing happens
  expect(await countOf(page, "place.chest")).toBe(1);
  await page.keyboard.press("e");

  const row = await findRow(page, 3);
  const a = row;
  const b = { tx: row.tx + 1, ty: row.ty };
  const c = { tx: row.tx + 2, ty: row.ty };
  await teleport(page, { tx: b.tx, ty: b.ty - 1 });
  await selectItem(page, "place.fence-wattle");
  await clickTile(page, a);
  await clickTile(page, b);
  await expect
    .poll(async () => (await objectOn(page, b))?.type)
    .toBe("object.fence-wattle");
  expect((await objectOn(page, a))?.type).toBe("object.fence-wattle");
  expect(
    await page.evaluate(
      ({ tx, ty }) =>
        window.__MY_FARM__!.sim.maps.get("map.farm").blocked[
          ty * window.__MY_FARM__!.sim.maps.get("map.farm").width + tx
        ],
      b,
    ),
  ).toBe(1);

  await selectItem(page, "place.chest");
  await clickTile(page, c);
  await expect
    .poll(async () => (await objectOn(page, c))?.type)
    .toBe("object.chest");

  // A stone path above the chest.
  const above = { tx: c.tx, ty: c.ty - 1 };
  await selectItem(page, "place.path-stone");
  await clickTile(page, above);
  await expect
    .poll(() =>
      page.evaluate(
        ({ tx, ty }) =>
          window.__MY_FARM__!.sim.state.building.maps["map.farm"]!.paths[
            `${tx},${ty}`
          ],
        above,
      ),
    )
    .toBe("path.stone");

  // Store wood in the chest.
  await clickTile(page, c, "right");
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.chestOpen()))
    .toBe(true);
  await clickUi(page, `chest.inventory.${await slotOf(page, "item.wood")}`, {
    shift: true,
  });
  await expect.poll(() => countOf(page, "item.wood")).toBe(0);
  await page.keyboard.press("Escape");
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.chestOpen()))
    .toBe(false);

  // A chest with items resists the axe.
  await page.keyboard.press("2");
  await clickTile(page, c);
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.notice()))
    .toContain("Empty the chest");
  expect((await objectOn(page, c))?.type).toBe("object.chest");

  await clickTile(page, c, "right");
  await expect
    .poll(() => page.evaluate(() => window.__MY_FARM__!.chestOpen()))
    .toBe(true);
  await clickUi(page, "chest.0", { shift: true });
  await expect.poll(() => countOf(page, "item.wood")).toBe(6);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(450);
  await clickTile(page, c);
  await expect.poll(async () => await objectOn(page, c)).toBeNull();
  expect(await countOf(page, "place.chest")).toBe(1);

  // The axe picks the fence back up too.
  await page.waitForTimeout(450);
  await clickTile(page, b);
  await expect.poll(async () => await objectOn(page, b)).toBeNull();
  expect(await countOf(page, "place.fence-wattle")).toBe(1);
  expect(errors).toEqual([]);
});
