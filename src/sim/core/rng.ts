import type { RngState } from './types';

/**
 * Seeded PRNG (mulberry32). It reads and writes the given state object, so the
 * state stored in GameState is always current and can be saved as-is.
 */
export class Rng {
  constructor(readonly state: RngState) {}

  static createState(seed: number): RngState {
    return { s: seed >>> 0 };
  }

  /** Float in [0, 1). */
  next(): number {
    this.state.s = (this.state.s + 0x6d2b79f5) >>> 0;
    let t = this.state.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Integer in [min, max], both inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('pick from empty list');
    return items[Math.floor(this.next() * items.length)] as T;
  }
}
