import type Phaser from 'phaser';
import type { GameMap } from '../sim';
import { textureKey } from './assets';
import { DEPTH, TILE } from './config';

/** How often a ripple may start (ms), and how long each of its three rings shows. */
const RIPPLE_EVERY_MS = 900;
const RIPPLE_FRAME_MS = 260;
const RIPPLE_CHANCE = 0.55;

/**
 * Ambient rings on open water: now and then a ripple spreads on a random water tile in view,
 * as if a fish touched the surface. Presentation only, so it uses Math.random, not the seeded RNG.
 */
export class WaterRipples {
  private next = 0;
  private readonly live = new Set<Phaser.GameObjects.Sprite>();

  constructor(private readonly scene: Phaser.Scene) {}

  update(time: number, map: GameMap, view: Phaser.Geom.Rectangle): void {
    if (time < this.next) return;
    this.next = time + RIPPLE_EVERY_MS;
    const key = textureKey.sprite('fx/ripple');
    if (
      Math.random() > RIPPLE_CHANCE ||
      !this.scene.textures.exists(key) ||
      this.live.size > 6
    )
      return;
    const x0 = Math.max(0, Math.floor(view.x / TILE));
    const y0 = Math.max(0, Math.floor(view.y / TILE));
    const x1 = Math.min(map.width - 1, Math.floor(view.right / TILE));
    const y1 = Math.min(map.height - 1, Math.floor(view.bottom / TILE));
    if (x1 < x0 || y1 < y0) return;
    for (let tries = 0; tries < 12; tries++) {
      const tx = x0 + Math.floor(Math.random() * (x1 - x0 + 1));
      const ty = y0 + Math.floor(Math.random() * (y1 - y0 + 1));
      const i = ty * map.width + tx;
      if (!map.water[i] || map.occupant[i]) continue;
      this.spawn(key, tx * TILE + TILE / 2, ty * TILE + TILE / 2);
      return;
    }
  }

  private spawn(key: string, x: number, y: number): void {
    const s = this.scene.add.sprite(x, y, key, 0).setDepth(DEPTH.shadows - 0.5);
    this.live.add(s);
    let frame = 0;
    this.scene.time.addEvent({
      delay: RIPPLE_FRAME_MS,
      repeat: 2,
      callback: () => {
        frame++;
        if (frame < 3) s.setFrame(frame);
        else
          this.scene.tweens.add({
            targets: s,
            alpha: 0,
            duration: RIPPLE_FRAME_MS,
            onComplete: () => {
              this.live.delete(s);
              s.destroy();
            },
          });
      },
    });
  }

  destroy(): void {
    for (const s of this.live) s.destroy();
    this.live.clear();
  }
}
