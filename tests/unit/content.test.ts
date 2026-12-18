import { describe, expect, it } from 'vitest';
import { bundledContent, ContentError, loadContent } from '../../src/content';

describe('content', () => {
  it('bundled content validates', () => {
    const c = loadContent();
    expect(c.balance.time.secondsPerTick).toBe(7);
    expect(c.objects.get('object.house')?.size).toEqual([96, 88]);
  });

  it('rejects invalid balance values', () => {
    const balance = structuredClone(bundledContent.balance) as { time: { minutesPerTick: number } };
    balance.time.minutesPerTick = -1;
    expect(() => loadContent({ ...bundledContent, balance })).toThrow(ContentError);
  });

  it('rejects bad IDs and dangling map references', () => {
    expect(() => loadContent({ ...bundledContent, objects: { objects: [{ id: 'House', sprite: 'house', size: [1, 1], collision: { x: 0, y: 0, w: 0, h: 0 } }] } })).toThrow(
      ContentError,
    );
    expect(() => loadContent({ ...bundledContent, world: { maps: [{ id: 'map.farm', file: 'a' }], startMap: 'map.town', homeMap: 'map.farm' } })).toThrow(
      /startMap/,
    );
  });
});
