import type Phaser from 'phaser';
import type { Content } from '../content';
import { fruitOverlaySprites, textureKey } from './assets';

// Runtime placeholders for art that is not in public/assets yet. Each one is a
// simple shape of the documented size with a 1 px magenta marker in the top-left
// corner (the project's placeholder convention), so it is easy to spot. Real art
// with the same name replaces it with no code change.

type G = Phaser.GameObjects.Graphics;
type Draw = (g: G) => void;

const MARK = 0xff00ff;
const C = {
  outline: 0x20150d,
  wood: [0x4a2e1a, 0x684226, 0x8a5a34, 0xab7646, 0xc8955c],
  leaf: [0x435a20, 0x65792a, 0x93912e, 0xc0a23a],
  stone: [0x58504a, 0x766c62, 0x988b7e, 0xb9ab9a, 0xd6cab8],
  soil: 0x714524,
  blue: [0x3c6288, 0x5480a8, 0x76a0c4],
  red: [0x7e2418, 0xb03a2e, 0xe06a50],
  berry: [0x2a1430, 0x4a2550, 0x7a4a82],
  gold: [0x9a6a22, 0xc89a3a, 0xe8c860],
  potato: [0x7a5230, 0xa87a4a, 0xc89a68],
  paper: [0xb8a888, 0xd8ccb0],
};

/** Colours of a crop's placeholder: leaves and produce. */
const CROP_COLORS: Record<string, { leaf: number; fruit: number; fruitLight: number; seed: number }> = {
  radish: { leaf: C.leaf[1]!, fruit: 0xc04a5a, fruitLight: 0xe88a90, seed: 0x8a5a34 },
  wheat: { leaf: C.gold[0]!, fruit: C.gold[1]!, fruitLight: C.gold[2]!, seed: C.gold[1]! },
  potato: { leaf: C.leaf[0]!, fruit: C.potato[1]!, fruitLight: C.potato[2]!, seed: C.potato[0]! },
  tomato: { leaf: C.leaf[1]!, fruit: C.red[1]!, fruitLight: C.red[2]!, seed: 0xd8c070 },
};
const cropColors = (name: string) => CROP_COLORS[name] ?? { leaf: C.leaf[1]!, fruit: MARK, fruitLight: MARK, seed: C.wood[2]! };

/** One growth stage of a placeholder crop in the 16x16 cell starting at x0. */
function drawCropStage(g: G, x0: number, stage: number, name: string): void {
  const c = cropColors(name);
  const x = x0 + 8;
  if (stage === 0) {
    g.fillStyle(c.seed).fillRect(x - 3, 13, 2, 1).fillRect(x + 1, 12, 2, 1);
    g.fillStyle(c.leaf).fillRect(x, 10, 1, 3).fillRect(x - 1, 10, 1, 1).fillRect(x + 1, 9, 1, 1);
    return;
  }
  const h = stage === 1 ? 6 : 10;
  if (name === 'wheat') {
    g.lineStyle(1, stage < 3 ? C.leaf[2]! : c.leaf, 1);
    for (const dx of [-4, -1, 2, 5]) g.lineBetween(x + dx, 15, x + dx - 1, 15 - h);
    if (stage === 3) {
      g.fillStyle(c.fruitLight);
      for (const dx of [-4, -1, 2, 5]) g.fillRect(x + dx - 2, 15 - h - 1, 2, 4);
    }
    return;
  }
  g.fillStyle(c.leaf).fillEllipse(x - 3, 15 - h / 2, 5, h).fillEllipse(x + 3, 15 - h / 2, 5, h);
  g.fillStyle(C.leaf[2]!).fillEllipse(x, 14 - h / 2, 4, h - 1);
  if (stage === 3) {
    g.fillStyle(c.fruit).fillCircle(x - 2, 12, 2).fillCircle(x + 3, 10, 2);
    g.fillStyle(c.fruitLight).fillRect(x - 3, 11, 1, 1).fillRect(x + 2, 9, 1, 1);
  }
}

/** Seed packet icon in the crop's colours. */
function seedPacket(name: string): Draw {
  return (g) => {
    const c = cropColors(name);
    g.fillStyle(C.paper[0]!).fillRect(3, 2, 10, 13);
    g.fillStyle(C.paper[1]!).fillRect(3, 2, 9, 12);
    g.fillStyle(C.wood[1]!).fillRect(3, 2, 10, 2);
    g.fillStyle(c.fruit).fillCircle(8, 9, 3);
    g.fillStyle(c.leaf).fillRect(7, 5, 2, 2);
  };
}

/** Harvested crop icon. */
function produce(name: string): Draw {
  return (g) => {
    const c = cropColors(name);
    if (name === 'wheat') {
      g.lineStyle(1, c.leaf, 1).lineBetween(5, 15, 9, 3).lineBetween(8, 15, 9, 3).lineBetween(11, 15, 9, 3);
      g.fillStyle(c.fruitLight).fillEllipse(9, 4, 4, 6).fillEllipse(6, 6, 3, 5).fillEllipse(12, 6, 3, 5);
      return;
    }
    g.fillStyle(c.fruit).fillEllipse(8, 10, name === 'potato' ? 11 : 9, name === 'potato' ? 8 : 9);
    g.fillStyle(c.fruitLight).fillEllipse(6, 8, 3, 3);
    if (name !== 'potato') g.fillStyle(C.leaf[1]!).fillEllipse(6, 4, 5, 3).fillEllipse(10, 4, 5, 3);
  };
}

const handle = (g: G, x1: number, y1: number, x2: number, y2: number) => g.lineStyle(2, C.wood[3]!, 1).lineBetween(x1, y1, x2, y2);

/** Object sprites by sprite name (objects.json `sprite`). */
const SPRITES: Record<string, Draw> = {
  stump: (g) => {
    g.fillStyle(C.wood[0]!).fillRect(9, 22, 14, 9).fillRect(7, 28, 3, 3).fillRect(22, 28, 3, 3);
    g.fillStyle(C.wood[2]!).fillRect(10, 22, 4, 9);
    g.fillStyle(C.wood[4]!).fillEllipse(16, 22, 14, 6);
    g.lineStyle(1, C.wood[2]!, 1).strokeEllipse(16, 22, 7, 3);
  },
  'tree-oak-stage-0': (g) => {
    g.fillStyle(C.soil).fillEllipse(8, 14, 10, 4);
    g.fillStyle(C.wood[3]!).fillEllipse(8, 12, 4, 3);
    g.lineStyle(1, C.leaf[1]!, 1).lineBetween(8, 12, 8, 8);
    g.fillStyle(C.leaf[2]!).fillEllipse(10, 8, 4, 2);
  },
  'tree-oak-stage-1': (g) => {
    g.fillStyle(C.wood[1]!).fillRect(7, 16, 2, 16);
    g.fillStyle(C.leaf[1]!).fillEllipse(5, 19, 6, 4).fillEllipse(11, 16, 6, 4);
    g.fillStyle(C.leaf[2]!).fillEllipse(8, 12, 7, 6);
  },
  'tree-oak-stage-2': (g) => {
    g.fillStyle(C.wood[1]!).fillRect(13, 28, 6, 20);
    g.fillStyle(C.wood[3]!).fillRect(14, 28, 2, 20);
    g.fillStyle(C.leaf[0]!).fillCircle(16, 20, 13);
    g.fillStyle(C.leaf[1]!).fillCircle(15, 18, 11);
    g.fillStyle(C.leaf[2]!).fillCircle(12, 14, 5);
  },
};

/** A small sapling (16x16) or a young plant (16x32) with the given leaf colours. */
function seedling(leaf: number, light: number): Draw {
  return (g) => {
    g.fillStyle(C.soil).fillEllipse(8, 14, 10, 4);
    g.lineStyle(1, C.wood[2]!, 1).lineBetween(8, 13, 8, 7);
    g.fillStyle(leaf).fillEllipse(6, 8, 5, 3);
    g.fillStyle(light).fillEllipse(10, 6, 5, 3);
  };
}
function youngPlant(leaf: number, light: number, berry?: number): Draw {
  return (g) => {
    g.fillStyle(C.wood[1]!).fillRect(7, 18, 2, 14);
    g.fillStyle(leaf).fillEllipse(8, 20, 14, 10);
    g.fillStyle(light).fillEllipse(7, 17, 9, 6);
    if (berry !== undefined) g.fillStyle(berry).fillRect(4, 22, 2, 2).fillRect(11, 20, 2, 2);
  };
}
SPRITES['tree-apple-stage-0'] = seedling(C.leaf[1]!, C.leaf[2]!);
SPRITES['tree-apple-stage-1'] = (g) => {
  g.fillStyle(C.wood[1]!).fillRect(7, 14, 2, 18);
  g.fillStyle(C.leaf[1]!).fillEllipse(8, 13, 12, 10);
  g.fillStyle(C.leaf[2]!).fillEllipse(7, 11, 7, 5);
};
SPRITES['tree-apple-stage-2'] = (g) => {
  g.fillStyle(C.wood[1]!).fillRect(14, 28, 4, 20);
  g.fillStyle(C.leaf[0]!).fillCircle(16, 20, 12);
  g.fillStyle(C.leaf[2]!).fillCircle(14, 17, 8);
  g.fillStyle(C.red[2]!).fillRect(10, 22, 1, 1).fillRect(20, 16, 1, 1);
};
SPRITES['bush-blackberry-stage-0'] = seedling(C.leaf[0]!, C.leaf[1]!);
SPRITES['bush-blackberry-stage-1'] = youngPlant(C.leaf[0]!, C.leaf[1]!);

/** Sheets with several frames, drawn frame by frame into cells of the object's size. */
const SHEETS: Record<string, (g: G, x0: number, frame: number) => void> = {
  // Wattle fence: frame = mask of connected neighbours (N=1 E=2 S=4 W=8).
  'fence-wattle-auto': (g, x0, mask) => {
    const cx = x0 + 8;
    g.fillStyle(C.wood[1]!).fillRect(cx - 1, 14, 3, 18);
    g.fillStyle(C.wood[3]!).fillRect(cx - 1, 14, 1, 18);
    const rail = (x1: number, x2: number) => {
      g.fillStyle(C.wood[2]!).fillRect(x1, 19, x2 - x1, 3).fillRect(x1, 25, x2 - x1, 3);
      g.fillStyle(C.wood[4]!).fillRect(x1, 19, x2 - x1, 1).fillRect(x1, 25, x2 - x1, 1);
    };
    if (mask & 2) rail(cx + 2, x0 + 16);
    if (mask & 8) rail(x0, cx - 1);
    if (mask & 1) g.fillStyle(C.wood[2]!).fillRect(cx - 1, 6, 3, 8);
    if (mask & 4) g.fillStyle(C.wood[2]!).fillRect(cx - 2, 28, 5, 4);
  },
  // Gate: horizontal closed, horizontal open, vertical closed, vertical open.
  gate: (g, x0, frame) => {
    const vertical = frame >= 2;
    const open = frame % 2 === 1;
    g.fillStyle(C.wood[0]!);
    if (vertical) g.fillRect(x0 + 6, 8, 4, 4).fillRect(x0 + 6, 28, 4, 4);
    else g.fillRect(x0, 14, 2, 18).fillRect(x0 + 14, 14, 2, 18);
    g.fillStyle(open ? C.wood[1]! : C.wood[3]!);
    if (open) {
      if (vertical) g.fillRect(x0 + 2, 10, 3, 14);
      else g.fillRect(x0 + 2, 16, 3, 14);
    } else if (vertical) g.fillRect(x0 + 7, 12, 2, 16);
    else {
      g.fillRect(x0 + 2, 18, 12, 3).fillRect(x0 + 2, 25, 12, 3);
      g.fillStyle(C.wood[4]!).fillRect(x0 + 7, 17, 2, 12);
    }
  },
  // Chest: closed, open.
  chest: (g, x0, frame) => {
    g.fillStyle(C.wood[1]!).fillRect(x0 + 2, 6, 12, 9);
    g.fillStyle(C.wood[3]!).fillRect(x0 + 2, 6, 12, 2);
    g.fillStyle(C.gold[1]!).fillRect(x0 + 7, 8, 2, 3);
    if (frame === 1) {
      g.fillStyle(C.outline).fillRect(x0 + 3, 4, 10, 3);
      g.fillStyle(C.wood[2]!).fillRect(x0 + 2, 1, 12, 3);
    } else g.fillStyle(C.wood[2]!).fillRect(x0 + 2, 4, 12, 3);
  },
};

/** Fruit positions (fraction of the sprite size) for overlays. */
const FRUIT_SPOTS = [
  [0.38, 0.32],
  [0.62, 0.42],
  [0.45, 0.55],
] as const;
function fruitOverlay(count: number, w: number, h: number, color: number, light: number): Draw {
  return (g) => {
    for (const [fx, fy] of FRUIT_SPOTS.slice(0, count)) {
      const x = Math.round(fx * w);
      const y = Math.round(fy * h);
      g.fillStyle(color).fillCircle(x, y, w > 32 ? 2.5 : 1.5);
      g.fillStyle(light).fillRect(x - 1, y - 1, 1, 1);
    }
  };
}

/** Placed path tiles: straw, wood, stone. */
const FLOORS: Record<string, Draw> = {
  'path-straw': (g) => {
    g.fillStyle(C.gold[1]!).fillRect(0, 0, 16, 16);
    g.lineStyle(1, C.gold[2]!, 1).lineBetween(1, 3, 9, 2).lineBetween(5, 8, 15, 7).lineBetween(2, 13, 11, 12);
    g.lineStyle(1, C.gold[0]!, 1).lineBetween(8, 5, 14, 4).lineBetween(1, 10, 6, 10);
  },
  'path-wood': (g) => {
    g.fillStyle(C.wood[2]!).fillRect(0, 0, 16, 16);
    g.fillStyle(C.wood[1]!).fillRect(0, 5, 16, 1).fillRect(0, 10, 16, 1).fillRect(0, 15, 16, 1);
    g.fillStyle(C.wood[3]!).fillRect(0, 0, 16, 1).fillRect(0, 6, 16, 1).fillRect(0, 11, 16, 1);
  },
  'path-stone': (g) => {
    g.fillStyle(C.stone[1]!).fillRect(0, 0, 16, 16);
    g.fillStyle(C.stone[3]!).fillRoundedRect(1, 1, 6, 6, 1).fillRoundedRect(9, 1, 6, 5, 1).fillRoundedRect(1, 9, 5, 6, 1).fillRoundedRect(8, 8, 7, 7, 1);
  },
};

/** Inventory icons (16x16) by item ID. */
const ITEMS: Record<string, Draw> = {
  'item.wood': (g) => {
    g.fillStyle(C.wood[2]!).fillRect(2, 5, 11, 7);
    g.fillStyle(C.wood[1]!).fillRect(2, 10, 11, 2);
    g.fillStyle(C.wood[4]!).fillEllipse(13, 8, 4, 7);
  },
  'item.stone': (g) => {
    g.fillStyle(C.stone[1]!).fillEllipse(8, 10, 12, 8);
    g.fillStyle(C.stone[3]!).fillEllipse(7, 9, 9, 5);
    g.fillStyle(C.stone[4]!).fillRect(5, 7, 3, 1);
  },
  'item.fiber': (g) => {
    g.lineStyle(1, C.leaf[2]!, 1).lineBetween(5, 14, 6, 2).lineBetween(8, 14, 8, 3).lineBetween(11, 14, 10, 2);
    g.lineStyle(1, C.leaf[1]!, 1).lineBetween(4, 11, 12, 11);
  },
  'item.tree-seed': (g) => {
    g.fillStyle(C.wood[3]!).fillEllipse(8, 10, 7, 8);
    g.fillStyle(C.wood[1]!).fillEllipse(8, 6, 9, 4);
    g.fillStyle(C.wood[0]!).fillRect(8, 2, 1, 3);
  },
  'tool.hoe': (g) => {
    handle(g, 3, 14, 11, 4);
    g.fillStyle(C.stone[2]!).fillRect(9, 2, 6, 3);
  },
  'tool.axe': (g) => {
    handle(g, 4, 14, 10, 3);
    g.fillStyle(C.stone[2]!).fillRect(9, 2, 5, 6);
    g.fillStyle(C.stone[4]!).fillRect(13, 2, 1, 6);
  },
  'tool.watering-can': (g) => {
    g.fillStyle(C.blue[1]!).fillRect(3, 7, 8, 7);
    g.fillStyle(C.blue[2]!).fillRect(3, 7, 8, 2);
    g.lineStyle(2, C.blue[0]!, 1).lineBetween(11, 10, 14, 5).strokeRect(5, 4, 4, 3);
  },
  'tool.pickaxe': (g) => {
    handle(g, 8, 15, 8, 4);
    g.fillStyle(C.stone[2]!).fillRect(2, 3, 12, 2).fillRect(1, 5, 2, 2).fillRect(13, 5, 2, 2);
  },
  'tool.scythe': (g) => {
    handle(g, 4, 15, 9, 2);
    g.fillStyle(C.stone[4]!).fillTriangle(9, 2, 15, 5, 9, 5);
  },
  'food.apple': (g) => {
    g.fillStyle(C.red[1]!).fillCircle(8, 10, 5);
    g.fillStyle(C.red[2]!).fillCircle(6, 8, 2);
    g.fillStyle(C.wood[1]!).fillRect(8, 3, 1, 3);
    g.fillStyle(C.leaf[2]!).fillEllipse(11, 4, 4, 2);
  },
  'seed.radish': seedPacket('radish'),
  'seed.wheat': seedPacket('wheat'),
  'seed.potato': seedPacket('potato'),
  'seed.tomato': seedPacket('tomato'),
  'crop.radish': produce('radish'),
  'crop.wheat': produce('wheat'),
  'crop.potato': produce('potato'),
  'crop.tomato': produce('tomato'),
  'item.hay': (g) => {
    g.fillStyle(C.gold[0]!).fillEllipse(8, 10, 13, 9);
    g.fillStyle(C.gold[1]!).fillEllipse(8, 9, 11, 7);
    g.lineStyle(1, C.gold[2]!, 1).lineBetween(4, 8, 12, 7).lineBetween(5, 11, 11, 10);
    g.fillStyle(C.wood[1]!).fillRect(7, 5, 2, 9);
  },
  'sapling.apple': (g) => {
    seedling(C.leaf[1]!, C.leaf[2]!)(g);
    g.fillStyle(C.red[1]!).fillRect(11, 9, 2, 2);
  },
  'sapling.blackberry': (g) => {
    seedling(C.leaf[0]!, C.leaf[1]!)(g);
    g.fillStyle(C.berry[1]!).fillRect(11, 9, 2, 2);
  },
  'place.fence-wattle': (g) => {
    g.fillStyle(C.wood[1]!).fillRect(3, 3, 2, 12).fillRect(11, 3, 2, 12);
    g.fillStyle(C.wood[3]!).fillRect(1, 6, 14, 2).fillRect(1, 11, 14, 2);
  },
  'place.gate': (g) => {
    g.fillStyle(C.wood[0]!).fillRect(1, 2, 2, 13).fillRect(13, 2, 2, 13);
    g.fillStyle(C.wood[3]!).fillRect(3, 5, 10, 2).fillRect(3, 11, 10, 2).fillRect(7, 5, 2, 8);
  },
  'place.chest': (g) => SHEETS.chest!(g, 0, 0),
  'place.path-straw': (g) => {
    FLOORS['path-straw']!(g);
    g.lineStyle(1, C.outline, 1).strokeRect(0.5, 0.5, 15, 15);
  },
  'place.path-wood': (g) => {
    FLOORS['path-wood']!(g);
    g.lineStyle(1, C.outline, 1).strokeRect(0.5, 0.5, 15, 15);
  },
  'place.path-stone': (g) => {
    FLOORS['path-stone']!(g);
    g.lineStyle(1, C.outline, 1).strokeRect(0.5, 0.5, 15, 15);
  },
  'food.blackberry': (g) => {
    g.fillStyle(C.berry[1]!);
    for (const [x, y] of [[6, 8], [10, 8], [8, 10], [6, 12], [10, 12], [8, 14]] as const) g.fillCircle(x, y, 2);
    g.fillStyle(C.berry[2]!).fillRect(6, 7, 1, 1).fillRect(10, 7, 1, 1);
    g.fillStyle(C.leaf[1]!).fillEllipse(8, 4, 8, 3);
  },
};

function generate(scene: Phaser.Scene, key: string, w: number, h: number, draw: Draw | undefined): void {
  const g = scene.make.graphics({}, false);
  if (draw) draw(g);
  else {
    g.fillStyle(MARK, 0.35).fillRect(0, 0, w, h);
    g.lineStyle(1, MARK, 1).strokeRect(0.5, 0.5, w - 1, h - 1);
  }
  g.fillStyle(MARK, 1).fillRect(0, 0, 1, 1);
  g.generateTexture(key, w, h);
  g.destroy();
}

/** Creates a placeholder texture for every object sprite and item icon that did not load. Returns their keys. */
export function ensurePlaceholderTextures(scene: Phaser.Scene, content: Content): string[] {
  const made: string[] = [];
  for (const def of content.objects.values()) {
    const key = textureKey.sprite(def.sprite);
    if (scene.textures.exists(key)) continue;
    const [w, h] = def.size;
    if (def.frames) {
      const n = def.frames;
      const sheet = SHEETS[def.sprite];
      generate(scene, key, w * n, h, sheet ? (g) => Array.from({ length: n }, (_, i) => sheet(g, i * w, i)) : undefined);
      // Frames named 0..n-1, like a loaded spritesheet.
      const texture = scene.textures.get(key);
      for (let i = 0; i < n; i++) texture.add(i, 0, i * w, 0, w, h);
    } else generate(scene, key, w, h, SPRITES[def.sprite]);
    made.push(key);
  }
  for (const tree of content.trees.values()) {
    const grown = tree.fruit && content.objects.get(tree.stages[tree.stages.length - 1]!.object);
    if (!grown || !tree.fruit) continue;
    const berry = tree.fruit.item.includes('berry');
    fruitOverlaySprites(grown.sprite, tree.fruit.max).forEach((name, i) => {
      const key = textureKey.sprite(name);
      if (scene.textures.exists(key)) return;
      const [w, h] = grown.size;
      generate(scene, key, w, h, fruitOverlay(i + 1, w, h, berry ? C.berry[1]! : C.red[1]!, berry ? C.berry[2]! : C.red[2]!));
      made.push(key);
    });
  }
  for (const p of content.building.paths) {
    const key = textureKey.floor(p.tile);
    if (!scene.textures.exists(key)) generate(scene, key, 16, 16, FLOORS[p.tile]);
  }
  const coin = textureKey.ui('coin');
  if (!scene.textures.exists(coin)) {
    generate(scene, coin, 12, 12, (g) => {
      g.fillStyle(C.gold[0]!).fillCircle(6, 6, 5);
      g.fillStyle(C.gold[2]!).fillCircle(5.5, 5.5, 4);
      g.fillStyle(C.gold[1]!).fillRect(5, 3, 2, 6);
    });
    made.push(coin);
  }
  for (const item of content.items.values()) {
    const key = textureKey.item(item.id);
    if (scene.textures.exists(key)) continue;
    generate(scene, key, 16, 16, ITEMS[item.id]);
    made.push(key);
  }
  for (const crop of content.crops.values()) {
    const key = textureKey.crop(crop.sprite);
    if (scene.textures.exists(key)) continue;
    const frames = crop.stageStarts.length + 1;
    generate(scene, key, frames * 16, 16, (g) => {
      for (let i = 0; i < frames; i++) drawCropStage(g, i * 16, Math.min(3, Math.round((i * 3) / (frames - 1))), crop.sprite);
    });
    // Frames named 0..n-1, like a loaded spritesheet.
    const texture = scene.textures.get(key);
    for (let i = 0; i < frames; i++) texture.add(i, 0, i * 16, 0, 16, 16);
    made.push(key);
  }
  return made;
}
