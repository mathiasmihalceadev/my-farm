import type { Vec2 } from '../../sim/core/types';

/** A stick's deflection as a walking direction: one of 16 ways at full pace (few commands, smooth turns). */
export function stickDirection(stick: { x: number; y: number }): Vec2 {
  const step = Math.PI / 8;
  const a = Math.round(Math.atan2(stick.y, stick.x) / step) * step;
  const r = (v: number) => (Math.abs(v) < 1e-6 ? 0 : Math.round(v * 1000) / 1000);
  return { x: r(Math.cos(a)), y: r(Math.sin(a)) };
}
