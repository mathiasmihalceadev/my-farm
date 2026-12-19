import { describe, expect, it } from 'vitest';
import { GAME_HEIGHT, GAME_WIDTH } from '../../src/game/config';
import { cameraBounds } from '../../src/game/scaling';

describe('camera bounds', () => {
  it('are the map itself when it is larger than the screen', () => {
    expect(cameraBounds(1024, 704)).toEqual({ x: 0, y: 0, width: 1024, height: 704 });
  });

  it('centre a small map (an interior) on the axis where it is smaller than the screen', () => {
    expect(cameraBounds(160, 704)).toEqual({ x: Math.round((160 - GAME_WIDTH) / 2), y: 0, width: GAME_WIDTH, height: 704 });
    const b = cameraBounds(160, 96);
    expect([b.width, b.height]).toEqual([GAME_WIDTH, GAME_HEIGHT]);
    expect(b.x + b.width / 2).toBeCloseTo(80, 0);
    expect(b.y + b.height / 2).toBeCloseTo(48, 0);
  });
});
