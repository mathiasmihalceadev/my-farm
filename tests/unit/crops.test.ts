import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { cropStage } from '../../src/sim';
import en from '../../src/i18n/en.json';
import ro from '../../src/i18n/ro.json';

const assets = fileURLToPath(new URL('../../public/assets', import.meta.url));
/** Width and height of a PNG from its IHDR chunk. */
function pngSize(rel: string): [number, number] {
  const b = readFileSync(join(assets, rel));
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

describe('crops (v0.2: 15 crops)', () => {
  const c = loadContent();
  const crops = [...c.crops.values()];
  const cart = c.shops.get('shop.cart')!;

  it('has the v0.1 crops and the eleven new ones', () => {
    const names = crops.map((x) => x.id.replace('crop.', ''));
    for (const n of ['radish', 'wheat', 'potato', 'tomato', 'carrot', 'cabbage', 'pumpkin', 'corn', 'onion', 'garlic', 'pepper', 'beans', 'strawberry', 'eggplant', 'sunflower'])
      expect(names).toContain(n);
  });

  it('every crop: sheet with one frame per stage plus ready, seed for sale, sell price, names and icons', () => {
    for (const crop of crops) {
      const [w, h] = pngSize(`crops/${crop.sprite}.png`);
      expect(h, crop.id).toBe(crop.frame[1]);
      expect(w / crop.frame[0], crop.id).toBe(crop.stageStarts.length + 1);
      expect(cart.stock, crop.id).toContain(crop.seed);
      expect(c.items.get(crop.seed)?.buyPrice, crop.id).toBeGreaterThan(0);
      expect(c.items.get(crop.id)?.sellPrice, crop.id).toBeGreaterThan(0);
      for (const id of [crop.id, crop.seed]) {
        expect((en as Record<string, string>)[`items.${id}`], id).toBeTruthy();
        expect((ro as Record<string, string>)[`items.${id}`], id).toBeTruthy();
        expect(pngSize(`items/${id}.png`), id).toEqual([16, 16]);
      }
    }
  });

  it('stages follow growth: seed on day 0, ready only on the last day; regrowers drop back to the stage before ready', () => {
    for (const crop of crops) {
      const last = crop.stageStarts.length;
      expect(cropStage(crop, 0), crop.id).toBe(0);
      expect(cropStage(crop, crop.days - 1), crop.id).toBeLessThan(last);
      expect(cropStage(crop, crop.days), crop.id).toBe(last);
      if (crop.regrowDays) expect(cropStage(crop, crop.days - crop.regrowDays), crop.id).toBe(last - 1);
    }
  });

  it('a seed pays back: selling one harvest earns more than the seed costs', () => {
    for (const crop of crops) {
      const value = crop.harvest.reduce((n, h) => n + (c.items.get(h.item)?.sellPrice ?? 0) * h.count, 0);
      expect(value, crop.id).toBeGreaterThan(c.items.get(crop.seed)!.buyPrice!);
    }
  });
});
