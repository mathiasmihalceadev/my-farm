import { describe, expect, it } from "vitest";
import { loadContent } from "../../src/content";
import {
  generateRegion,
  type TilesetJson,
} from "../../src/sim/systems/worldgen";
import { readAsset } from "./helpers";

const content = loadContent();
const tileset = readAsset("tilesets/ground.json") as TilesetJson & {
  tiles: { id: number; type: string }[];
};
const idOf = (t: string) => tileset.tiles.find((x) => x.type === t)?.id;

type TiledMap = {
  width: number;
  tilewidth: number;
  layers: {
    name: string;
    data?: number[];
    objects?: { type: string; x: number; y: number }[];
  }[];
};

/** Lily pads sit on the tile above their anchor point (the sprite's feet are at its bottom edge). */
function liliesOnWater(map: TiledMap): { lilies: number; onWater: number } {
  const ground = map.layers.find((l) => l.name === "ground")!.data!;
  const water = new Set(
    tileset.tiles
      .filter((t) => /^water-\d+$/.test(t.type ?? ""))
      .map((t) => t.id + 1),
  );
  const T = map.tilewidth;
  const lilies = map.layers
    .find((l) => l.name === "objects")!
    .objects!.filter((o) => o.type === "object.lily");
  const onWater = lilies.filter((o) =>
    water.has(
      ground[Math.floor((o.y - 1) / T) * map.width + Math.floor(o.x / T)]!,
    ),
  ).length;
  return { lilies: lilies.length, onWater };
}

describe("water and paths in the ground tileset", () => {
  it("player-made paths keep their tile IDs (saved floors stay the same tiles)", () => {
    expect(idOf("path-straw-0")).toBe(74);
    expect(idOf("path-wood-0")).toBe(90);
    expect(idOf("path-stone-15")).toBe(121);
  });

  it("every water tile has three animation frames after the existing tiles", () => {
    for (let m = 0; m < 16; m++)
      for (let k = 1; k <= 3; k++) {
        const id = idOf(`water-${m}@${k}`);
        expect(id, `water-${m}@${k}`).toBeGreaterThan(121);
      }
  });
});

describe("lily pads and reeds", () => {
  it("float on the farm pond, with reeds on its shore", () => {
    const farm = readAsset("maps/farm.json") as TiledMap;
    const { lilies, onWater } = liliesOnWater(farm);
    expect(lilies).toBeGreaterThan(2);
    expect(onWater).toBe(lilies);
    expect(
      farm.layers
        .find((l) => l.name === "objects")!
        .objects!.some((o) => o.type === "object.reeds"),
    ).toBe(true);
  });

  it("float on the Codru lake", () => {
    const map = generateRegion(content, "map.codru", 11, tileset)
      .map as TiledMap;
    const { lilies, onWater } = liliesOnWater(map);
    expect(lilies).toBeGreaterThan(5);
    expect(onWater).toBe(lilies);
  });
});
