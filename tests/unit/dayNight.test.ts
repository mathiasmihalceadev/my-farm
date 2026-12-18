import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { nightFactor } from '../../src/game/dayNight';
import { integerZoom } from '../../src/game/scaling';
import { resolveAssetPath } from '../../src/game/assets';

const cfg = loadContent().balance.dayNight;

describe('presentation helpers', () => {
  it('night darkens from 18:00 to full night at 21:00 and is light at 6:00', () => {
    expect(nightFactor(360, cfg)).toBe(0);
    expect(nightFactor(18 * 60, cfg)).toBe(0);
    const mid = nightFactor(19 * 60 + 30, cfg);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    expect(nightFactor(21 * 60, cfg)).toBe(1);
    expect(nightFactor(25 * 60, cfg)).toBe(1);
  });

  it('integer zoom fits the window, minimum 1', () => {
    expect(integerZoom(1024, 576)).toBe(2);
    expect(integerZoom(1920, 1080)).toBe(3);
    expect(integerZoom(1600, 900)).toBe(3);
    expect(integerZoom(300, 200)).toBe(1);
  });

  it('resolves tileset paths relative to the map file', () => {
    expect(resolveAssetPath('assets/maps/farm.json', '../tilesets/ground.json')).toBe('assets/tilesets/ground.json');
    expect(resolveAssetPath('assets/tilesets/ground.json', 'ground.png')).toBe('assets/tilesets/ground.png');
  });
});
