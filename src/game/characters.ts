import type Phaser from 'phaser';
import type { Facing } from '../sim';
import { textureKey, type CharacterSheet } from './assets';

export interface AnimChoice {
  key: string;
  flipX: boolean;
}

const animKey = (character: string, row: string) => `${character}.${row}`;

/**
 * Registers one Phaser animation per row of the sheet, as described in its sibling JSON.
 * Walk rows loop; other rows play once, unless `loopAll` (animals: idle and eat loop too).
 */
export function createCharacterAnimations(scene: Phaser.Scene, character: string, sheet: CharacterSheet, loopAll = false): void {
  const texture = scene.textures.get(textureKey.character(character));
  const columns = Math.max(1, Math.floor(texture.getSourceImage().width / sheet.frame[0]));
  sheet.rows.forEach((row, r) => {
    const kind = row.startsWith('walk-') ? 'walk' : 'tool';
    const key = animKey(character, row);
    if (scene.anims.exists(key)) scene.anims.remove(key);
    scene.anims.create({
      key,
      frames: scene.anims.generateFrameNumbers(textureKey.character(character), { start: r * columns, end: r * columns + columns - 1 }),
      frameRate: sheet.fps[kind] ?? (kind === 'walk' ? 8 : loopAll ? 5 : 12),
      repeat: kind === 'walk' || loopAll ? -1 : 0,
    });
  });
}

/** Animation for an action and facing; uses the mirrored right row for left when the sheet says so. */
export function chooseAnim(character: string, sheet: CharacterSheet, action: string, facing: Facing): AnimChoice | null {
  if (sheet.rows.includes(`${action}-${facing}`)) return { key: animKey(character, `${action}-${facing}`), flipX: false };
  if (facing === 'left' && sheet.mirrorLeft && sheet.rows.includes(`${action}-right`)) return { key: animKey(character, `${action}-right`), flipX: true };
  return null;
}

/**
 * Walk animation for a heading: diagonal rows (`walk-downright`, `walk-upright`, mirrored for
 * left) when the sheet has them and both axes are set; otherwise the facing's walk row.
 */
export function chooseWalk(character: string, sheet: CharacterSheet, facing: Facing, heading: { x: number; y: number } | null): AnimChoice | null {
  if (heading && heading.x !== 0 && heading.y !== 0) {
    const row = heading.y > 0 ? 'walk-downright' : 'walk-upright';
    if (sheet.rows.includes(row) && (heading.x > 0 || sheet.mirrorLeft)) return { key: animKey(character, row), flipX: heading.x < 0 };
  }
  return chooseAnim(character, sheet, 'walk', facing);
}

/** First frame index of a row (used as the idle pose). */
export function firstFrameOf(scene: Phaser.Scene, character: string, sheet: CharacterSheet, row: string): number {
  const texture = scene.textures.get(textureKey.character(character));
  const columns = Math.max(1, Math.floor(texture.getSourceImage().width / sheet.frame[0]));
  return Math.max(0, sheet.rows.indexOf(row)) * columns;
}
