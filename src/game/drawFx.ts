import type Phaser from 'phaser';
import { drawPower, type Simulation } from '../sim';
import { textureKey } from './assets';
import { DEPTH } from './config';

/** The game's ink and paper (as in the HUD). */
const INK = 0x20150d;
const PAPER = 0xf4ecc8;
const DRAWING = 0xd29f6a;
const READY = 0xb3bb6c;
const SHAKE = 0xd36a43;
const STUCK_MS = 1400;

/**
 * v0.4 combat tuning: what a drawn bow or sling shows. A small meter under the farmer's feet fills to the
 * full draw (straw), turns green in the sweet spot and flickers red once the arm shakes; a ring of single
 * pixels round the pointer is as wide as the aim cone there (red past the shot's reach). Shots in the air
 * get a pixel of shadow on the ground; an arrow that stops in a tree stays stuck in it a moment.
 */
export class DrawFx {
  private readonly g: Phaser.GameObjects.Graphics;
  private stuck: { img: Phaser.GameObjects.Image; until: number }[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
  ) {
    this.g = scene.add.graphics().setDepth(DEPTH.lights + 1);
  }

  destroy(): void {
    this.g.destroy();
    for (const s of this.stuck) s.img.destroy();
    this.stuck = [];
  }

  /** A shot came down in a tree or a wall: the arrow sticks there a moment (stones just drop). */
  landed(e: { weapon: string; x: number; y: number; vx: number; vy: number; wall: boolean; left: boolean }, now: number): void {
    const w = this.sim.content.weapons.byItem.get(e.weapon);
    if (!e.wall || e.left || w?.ammo !== 'item.arrow' || !this.scene.textures.exists(textureKey.sprite('weapons/arrow'))) return;
    const img = this.scene.add
      .image(Math.round(e.x), Math.round(e.y), textureKey.sprite('weapons/arrow'))
      .setRotation(Math.atan2(e.vy, e.vx))
      .setOrigin(0.85, 0.5)
      .setDepth(DEPTH.objects + e.y + 14);
    this.stuck.push({ img, until: now + STUCK_MS });
  }

  /** Each frame: the meter and the cone while drawn, the shots' shadows, the stuck arrows fading. */
  sync(now: number, pointer: { x: number; y: number } | null, mapId: string): void {
    const g = this.g.clear();
    const st = this.sim.state;
    for (const pr of st.combat.projectiles) if (pr.mapId === mapId) g.fillStyle(INK, 0.35).fillRect(Math.round(pr.x) - 1, Math.round(pr.y) + 10, 2, 1);
    this.stuck = this.stuck.filter((s) => {
      const left = s.until - now;
      if (left <= 0) s.img.destroy();
      else s.img.setAlpha(Math.min(1, left / 400));
      return left > 0;
    });
    const dr = st.combat.draw;
    const w = dr && this.sim.content.weapons.byItem.get(dr.weapon);
    if (!dr || !w?.draw) return;
    const d = w.draw;
    const p = st.player;
    const shot = drawPower(w, dr.held);
    const shaking = dr.held > d.shake;
    const ready = shot.power >= 1 && !shaking;
    // the meter: 12 px under the feet, outlined in ink
    const mx = Math.round(p.x) - 7;
    const my = Math.round(p.y) + 3;
    g.fillStyle(INK, 0.85).fillRect(mx, my, 14, 4);
    const colour = shaking ? (Math.floor(now / 90) % 2 ? SHAKE : DRAWING) : ready ? READY : DRAWING;
    const fill = dr.held < d.min ? 0 : Math.max(1, Math.round(shot.power * 12));
    if (fill > 0) g.fillStyle(colour, 1).fillRect(mx + 1, my + 1, fill, 2);
    // the aim: a ring at the pointer as wide as the cone there
    if (!pointer) return;
    const ax = pointer.x - p.x;
    const ay = pointer.y - (p.y - 10);
    const dist = Math.hypot(ax, ay);
    const r = Math.max(3, Math.min(48, Math.round(dist * Math.tan((dr.spread / 2) * (Math.PI / 180)))));
    const far = dist > shot.range;
    g.fillStyle(far ? SHAKE : ready ? READY : PAPER, 0.9);
    ring(g, Math.round(pointer.x), Math.round(pointer.y), r);
    g.fillRect(Math.round(pointer.x), Math.round(pointer.y), 1, 1);
  }
}

/** A one-pixel ring (midpoint circle), crisp at any zoom. */
function ring(g: Phaser.GameObjects.Graphics, cx: number, cy: number, r: number): void {
  let x = r;
  let y = 0;
  let err = 1 - r;
  while (x >= y) {
    for (const [px, py] of [
      [x, y],
      [y, x],
      [-y, x],
      [-x, y],
      [-x, -y],
      [-y, -x],
      [y, -x],
      [x, -y],
    ] as const)
      g.fillRect(cx + px, cy + py, 1, 1);
    y++;
    if (err < 0) err += 2 * y + 1;
    else {
      x--;
      err += 2 * (y - x) + 1;
    }
  }
}
