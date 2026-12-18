import type Phaser from 'phaser';
import type { Content } from '../content';
import { textureKey } from './assets';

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
};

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
    generate(scene, key, def.size[0], def.size[1], SPRITES[def.sprite]);
    made.push(key);
  }
  for (const item of content.items.values()) {
    const key = textureKey.item(item.id);
    if (scene.textures.exists(key)) continue;
    generate(scene, key, 16, 16, ITEMS[item.id]);
    made.push(key);
  }
  return made;
}
