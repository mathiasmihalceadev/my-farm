/**
 * Deterministic hashing and smooth noise for world generation. Pure functions of (seed, coordinates):
 * any chunk can be generated on its own, in any order, in a worker or in a test, with the same result.
 */

/** 32-bit hash of a seed and two integers (a mix of murmur-style multiply/xor steps). */
export function hash3(seed: number, x: number, y: number): number {
  let h = (seed | 0) ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Uniform number in [0, 1) for (seed, x, y). */
export function rand3(seed: number, x: number, y: number): number {
  return hash3(seed, x, y) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Value noise in [0, 1): random values on an integer lattice, smoothly interpolated. */
export function valueNoise(seed: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const a = rand3(seed, x0, y0);
  const b = rand3(seed, x0 + 1, y0);
  const c = rand3(seed, x0, y0 + 1);
  const d = rand3(seed, x0 + 1, y0 + 1);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** Fractal noise in [0, 1): `octaves` layers of value noise, each twice as fine and half as strong. */
export function fbm(seed: number, x: number, y: number, octaves = 3): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(seed + i * 1013, x * f, y * f) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** One-dimensional smooth noise in [-1, 1) along `t` (for winding lines: streams, trails). */
export function wave(seed: number, t: number, octaves = 2): number {
  return fbm(seed, t, 0.5, octaves) * 2 - 1;
}
