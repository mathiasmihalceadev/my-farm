import { describe, expect, it } from 'vitest';
import { CharacterSheetSchema } from '../../src/game/assets';
import { chooseWalk } from '../../src/game/characters';
import { readAsset } from './helpers';
import { readFileSync } from 'node:fs';

const sheet = readAsset('sprites/farmer.json') as { frame: [number, number]; fps: Record<string, number>; mirrorLeft: boolean; rows: string[] };

/** Height of a PNG from its IHDR chunk. */
const pngHeight = (path: string) => readFileSync(path).readUInt32BE(20);

describe('farmer walk rows', () => {
  it('the sheet has the diagonal walk rows after the tool rows and the fighting rows after them, one row each', () => {
    expect(sheet.rows.slice(0, 3)).toEqual(['walk-down', 'walk-up', 'walk-right']);
    expect(sheet.rows.indexOf('sleep')).toBe(20); // earlier rows keep their places
    expect(sheet.rows.slice(21, 23)).toEqual(['walk-downright', 'walk-upright']);
    // v0.4: the fighting rows, then the bow and sneaking rows, come after them, so no earlier row moves
    expect(sheet.rows.slice(23)).toEqual(['sword-down', 'sword-up', 'sword-right', 'club-down', 'club-up', 'club-right', 'roll-down', 'roll-up', 'roll-right', 'sling-down', 'sling-up', 'sling-right', 'hurt', 'swordc-down', 'swordc-up', 'swordc-right', 'bow-down', 'bow-up', 'bow-right', 'sneak-down', 'sneak-up', 'sneak-right']);
    expect(pngHeight('public/assets/sprites/farmer.png')).toBe(sheet.rows.length * sheet.frame[1]);
    expect(CharacterSheetSchema.safeParse(sheet).success).toBe(true); // the game validates it at boot
  });

  it('walking diagonally picks the diagonal row, mirrored for left; straight walking keeps the facing row', () => {
    expect(chooseWalk('farmer', sheet, 'right', { x: 1, y: 1 })).toEqual({ key: 'farmer.walk-downright', flipX: false });
    expect(chooseWalk('farmer', sheet, 'left', { x: -1, y: 1 })).toEqual({ key: 'farmer.walk-downright', flipX: true });
    expect(chooseWalk('farmer', sheet, 'up', { x: 1, y: -1 })).toEqual({ key: 'farmer.walk-upright', flipX: false });
    expect(chooseWalk('farmer', sheet, 'left', { x: -1, y: -1 })).toEqual({ key: 'farmer.walk-upright', flipX: true });
    expect(chooseWalk('farmer', sheet, 'left', { x: -1, y: 0 })).toEqual({ key: 'farmer.walk-right', flipX: true });
    expect(chooseWalk('farmer', sheet, 'down', null)).toEqual({ key: 'farmer.walk-down', flipX: false });
  });

  it('a sheet without diagonal rows falls back to the facing row', () => {
    const plain = { ...sheet, rows: ['walk-down', 'walk-up', 'walk-right'] };
    expect(chooseWalk('animal', plain, 'right', { x: 1, y: 1 })).toEqual({ key: 'animal.walk-right', flipX: false });
  });
});
