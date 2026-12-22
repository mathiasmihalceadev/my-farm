import type Phaser from 'phaser';
import { carriedLight, pitchDark, type FallingRock, type Simulation } from '../sim';
import { textureKey } from './assets';
import { DEPTH, TILE } from './config';

const BRUSH = 'deepcave:light-brush';
const BRUSH_SIZE = 128;
/** Without a light of his own the farmer sees only his feet (tiles). */
const OWN_GLOW = 1.1;

/**
 * The deep cave on screen (v0.4 stage 5): the pitch dark, cut open only where light falls (the farmer's
 * lantern, shrunk while gold dust is in his eyes, and every light standing on the map), the shadows of rocks
 * coming down from the ceiling, and the cracks a slam leaves in the ground.
 */
export class DeepCaveView {
  private dark: Phaser.GameObjects.RenderTexture | null = null;
  private shade = 0;
  private brush: Phaser.GameObjects.Image | null = null;
  private rocks = new Map<FallingRock, { shadow: Phaser.GameObjects.Ellipse; rock: Phaser.GameObjects.Image | null }>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
    private readonly mapId: string,
  ) {
    const rule = pitchDark(sim, mapId);
    if (!rule) return;
    this.shade = rule.shade;
    if (!scene.textures.exists(BRUSH)) {
      // a soft round brush: fully clear in the middle, fading to nothing at the edge
      const tex = scene.textures.createCanvas(BRUSH, BRUSH_SIZE, BRUSH_SIZE)!;
      const c = tex.getContext();
      const r = BRUSH_SIZE / 2;
      const g = c.createRadialGradient(r, r, 0, r, r, r);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.85)');
      g.addColorStop(0.8, 'rgba(255,255,255,0.3)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, BRUSH_SIZE, BRUSH_SIZE);
      tex.refresh();
    }
  }

  /** True on a pitch-dark map: the scene's own night tint stays off. */
  get pitch(): boolean {
    return this.shade > 0;
  }

  destroy(): void {
    this.dark?.destroy();
    this.dark = null;
    this.brush?.destroy();
    this.brush = null;
    for (const r of this.rocks.values()) {
      r.shadow.destroy();
      r.rock?.destroy();
    }
    this.rocks.clear();
  }

  sync(time: number): void {
    this.syncRocks();
    if (this.pitch) this.drawDark(time);
  }

  /** The pitch dark: filled black, then light brushed away where it falls. */
  private drawDark(time: number): void {
    const cam = this.scene.cameras.main;
    const wv = cam.worldView;
    const w = Math.ceil(wv.width) + 2;
    const h = Math.ceil(wv.height) + 2;
    if (!this.dark || this.dark.width < w || this.dark.height < h) {
      this.dark?.destroy();
      this.dark = this.scene.add.renderTexture(0, 0, w + 32, h + 32).setOrigin(0).setDepth(DEPTH.night);
    }
    const rt = this.dark;
    const ox = Math.floor(wv.x) - 1;
    const oy = Math.floor(wv.y) - 1;
    rt.setPosition(ox, oy);
    rt.clear();
    rt.fill(0x04050a, this.shade);
    const p = this.sim.state.player;
    const light = carriedLight(this.sim);
    const blind = this.sim.state.enemies.blind ?? 0;
    // gold dust in the eyes: the light shrinks, and comes back over the last second
    const dim = blind > 0 ? 0.35 + 0.65 * Math.max(0, 1 - blind) : 1;
    const flicker = 1 + Math.sin(time / 140) * 0.02;
    const own = (light ? light.radius : OWN_GLOW) * TILE * dim * flicker;
    this.erase(p.x - ox, p.y - 10 - oy, own, light ? 1 : 0.8);
    // lights standing on the map (crystals, her lantern, fires)
    for (const o of this.sim.state.world.maps[this.mapId]?.objects ?? []) {
      const def = this.sim.content.objects.get(o.type);
      if (!def?.light) continue;
      const r = (def.lightRadius ?? this.sim.content.folklore.light.defaultRadius) * TILE;
      const x = o.x - ox;
      const y = o.y - Math.min(16, def.size[1] / 2) - oy;
      if (x < -r || y < -r || x > w + r || y > h + r) continue;
      this.erase(x, y, r * (1 + Math.sin(time / 400 + o.id) * 0.03), 0.9);
    }
  }

  private erase(x: number, y: number, radius: number, strength: number): void {
    const brush = (this.brush ??= this.scene.make.image({ key: BRUSH, add: false }));
    brush.setScale((radius * 2.2) / BRUSH_SIZE).setAlpha(strength);
    this.dark!.erase(brush, x, y);
  }

  /** Rocks on their way down: a shadow that grows, then the rock itself for the last moment of its fall. */
  private syncRocks(): void {
    const seen = new Set<FallingRock>();
    for (const r of this.sim.state.enemies.rocks ?? []) {
      if (r.mapId !== this.mapId) continue;
      seen.add(r);
      let v = this.rocks.get(r);
      if (!v) {
        v = { shadow: this.scene.add.ellipse(r.x, r.y, 4, 2, 0x000000, 0.45).setDepth(DEPTH.shadows), rock: null };
        this.rocks.set(r, v);
      }
      const near = Math.max(0, Math.min(1, 1 - r.t / 1.3));
      v.shadow.setSize(4 + r.area * 1.6 * near, 2 + r.area * 0.8 * near).setPosition(r.x, r.y).setAlpha(0.25 + 0.35 * near);
      if (r.t < 0.35) {
        const key = textureKey.sprite('cave/rock-small');
        if (!v.rock && this.scene.textures.exists(key)) v.rock = this.scene.add.image(r.x, r.y, key).setOrigin(0.5, 1);
        v.rock?.setPosition(r.x, r.y - (r.t / 0.35) * 70).setDepth(DEPTH.objects + r.y + 40);
      }
    }
    for (const [r, v] of this.rocks) {
      if (seen.has(r)) continue;
      v.shadow.destroy();
      v.rock?.destroy();
      this.rocks.delete(r);
    }
  }

  /** Cracks round where the stone toad landed, fading away. */
  cracks(x: number, y: number): void {
    const g = this.scene.add.graphics().setDepth(DEPTH.flat + y / 100_000);
    g.lineStyle(1, 0x3a302a, 0.9);
    for (let i = 0; i < 7; i++) {
      let a = (i / 7) * Math.PI * 2 + Math.sin(x + i) * 0.4;
      let cx = x;
      let cy = y;
      g.beginPath();
      g.moveTo(cx, cy);
      for (let k = 0; k < 3; k++) {
        a += Math.sin(cx * 0.7 + k) * 0.5;
        cx += Math.cos(a) * (5 + k * 2);
        cy += Math.sin(a) * (3 + k);
        g.lineTo(Math.round(cx), Math.round(cy));
      }
      g.strokePath();
    }
    this.scene.tweens.add({ targets: g, alpha: 0, delay: 1200, duration: 600, onComplete: () => g.destroy() });
  }
}
