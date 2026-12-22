import Phaser from 'phaser';
import type { WildActor, Simulation } from '../sim';
import { isWater } from '../sim';
import { textureKey, type CharacterSheet } from './assets';
import { DEPTH, TILE } from './config';

/** View-only sheets that fly about: bees, butterflies, fireflies and the eagle's shadow. */
export const FLYING_SHEETS = ['wild/bee', 'wild/butterflies', 'wild/firefly', 'wild/eagle-soar'];
/** Rows of the butterflies sheet, one per colour. */
const BUTTERFLIES = ['orange', 'white', 'yellow'];

interface ActorView {
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Ellipse;
  sheet: string;
}

/** A small thing flying about the camera (not in the simulation: it changes nothing). */
interface Critter {
  sprite: Phaser.GameObjects.Sprite;
  light: Phaser.GameObjects.Image | null;
  /** Wander centre, speed and phase. */
  cx: number;
  cy: number;
  phase: number;
  speed: number;
  life: number;
}

/** A bank of fog in world pixels (drawn into the one fog layer, not a game object of its own). */
interface Fog {
  x: number;
  y: number;
  rx: number;
  ry: number;
  wet: boolean;
  vx: number;
  /** Milliseconds since it was placed (it fades in, never pops). */
  life: number;
}

const FOG_KEY = 'fx:fog-layer';
/** The fog layer is drawn at a quarter of the game's resolution, over the view and a margin, and smoothed. */
const FOG_DOWN = 4;
const FOG_MARGIN = 96;
const FOG_W = Math.ceil((512 + FOG_MARGIN * 2) / FOG_DOWN);
const FOG_H = Math.ceil((288 + FOG_MARGIN * 2) / FOG_DOWN);
/** Redraw at most this often (it drifts slowly); also when the camera moved far. */
const FOG_REDRAW_MS = 120;
const BEES_PER_HIVE = 3;

/**
 * Wildlife on the shown map: the simulation's wild animals (poses by what they do, a fade when
 * they are gone), butterflies by day and fireflies at night, bees about hives, now and then an
 * eagle's shadow over the Codru, and the morning fog (thicker by the water).
 */
export class WildView {
  private actors = new Map<number, ActorView>();
  private butterflies: Critter[] = [];
  private fireflies: Critter[] = [];
  private bees = new Map<number, Phaser.GameObjects.Sprite[]>();
  private fog: Fog[] = [];
  private fogLayer: Phaser.GameObjects.Image | null = null;
  private fogDrawn = { at: -1e9, x: 0, y: 0, strength: -1 };
  private eagle: Phaser.GameObjects.Sprite | null = null;
  /** Rainbows drawn over surprises, by object id. */
  private rainbows = new Map<number, Phaser.GameObjects.Graphics>();
  /** Hives on this map, found again only when the world changed (maps hold tens of thousands of objects). */
  private hives: { rev: number; list: { id: number; x: number; y: number; wild: boolean }[] } = { rev: -1, list: [] };
  private eagleAt = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
    private readonly mapId: string,
    private readonly opts: { outdoor: boolean; fog: number; wild: boolean },
  ) {
    this.eagleAt = scene.time.now + 20_000 + Math.random() * 40_000;
  }

  destroy(): void {
    for (const v of this.actors.values()) {
      v.sprite.destroy();
      v.shadow.destroy();
    }
    this.actors.clear();
    for (const c of [...this.butterflies, ...this.fireflies]) {
      c.sprite.destroy();
      c.light?.destroy();
    }
    this.butterflies = [];
    this.fireflies = [];
    for (const list of this.bees.values()) list.forEach((b) => b.destroy());
    this.bees.clear();
    this.fog = [];
    this.fogLayer?.destroy();
    this.fogLayer = null;
    this.eagle?.destroy();
    for (const g of this.rainbows.values()) g.destroy();
    this.rainbows.clear();
  }

  /** Called every frame. */
  sync(time: number, delta: number): void {
    this.syncActors();
    if (!this.opts.outdoor) return;
    this.syncRainbows(time);
    const minute = this.sim.state.time.minute;
    const rain = this.sim.state.weather.today === 'rain';
    const view = this.scene.cameras.main.worldView;
    this.syncCritters(this.butterflies, !rain && minute >= 420 && minute < 1140 ? 4 : 0, view, time, delta, 'butterfly');
    this.syncCritters(this.fireflies, !rain && (minute >= 1230 || minute < 300) ? 9 : 0, view, time, delta, 'firefly');
    this.syncBees(time);
    this.syncFog(minute, view, delta, time);
    if (this.opts.wild) this.syncEagle(time, minute, rain, view);
  }

  // ------------------------------------------------------------------ wild animals

  private syncActors(): void {
    const seen = new Set<number>();
    for (const a of this.sim.state.wildlife.actors) {
      if (a.mapId !== this.mapId) continue;
      const def = this.sim.content.wildlife.species.get(a.species);
      if (!def) continue;
      const sheet = this.scene.registry.get(`sheet:${def.sprite}`) as CharacterSheet | undefined;
      if (!sheet || !this.scene.textures.exists(textureKey.character(def.sprite))) continue;
      seen.add(a.id);
      let v = this.actors.get(a.id);
      if (!v) {
        const sprite = this.scene.add.sprite(a.x, a.y, textureKey.character(def.sprite)).setOrigin(0.5, 1).setAlpha(0);
        this.scene.tweens.add({ targets: sprite, alpha: 1, duration: 500 });
        v = { sprite, shadow: this.scene.add.ellipse(a.x, a.y, Math.max(8, sheet.frame[0] * 0.45), 4, 0x20150d, 0.25).setDepth(DEPTH.shadows), sheet: def.sprite };
        this.actors.set(a.id, v);
      }
      this.pose(v, a, def.rows, !!def.flies);
      const y = Math.round(a.y);
      // an owl perches up in the trees; flying it goes higher still
      const lift = def.flies ? (a.mode === 'flee' ? 20 : 14) : 0;
      v.sprite.setPosition(Math.round(a.x), y - lift).setDepth(DEPTH.objects + y + lift);
      v.shadow.setPosition(Math.round(a.x), y - 1).setVisible(!def.flies || a.mode === 'flee');
    }
    for (const [id, v] of this.actors) {
      if (seen.has(id)) continue;
      this.actors.delete(id);
      v.shadow.destroy();
      this.scene.tweens.add({ targets: v.sprite, alpha: 0, duration: 350, onComplete: () => v.sprite.destroy() });
    }
  }

  private pose(v: ActorView, a: WildActor, rows: { idle: string; walk?: string | undefined; run?: string | undefined; eat?: string | undefined; curl?: string | undefined; hit?: string | undefined; ko?: string | undefined }, flies: boolean): void {
    const row = a.mode === 'down' ? (rows.ko ?? rows.idle) : a.mode === 'hurt' ? (rows.hit ?? rows.idle) : a.mode === 'flee' ? (rows.run ?? rows.walk ?? rows.idle) : a.mode === 'walk' ? (rows.walk ?? rows.idle) : a.mode === 'eat' ? (rows.eat ?? rows.idle) : a.mode === 'curl' ? (rows.curl ?? rows.idle) : rows.idle;
    const key = `${v.sheet}.${row}`;
    const s = v.sprite;
    const sideways = row.endsWith('-right');
    s.setFlipX(sideways && a.facing === 'left');
    if (s.anims.currentAnim?.key !== key) {
      if (!this.scene.anims.exists(key)) return;
      // curling up, a flinch and falling play once and stay
      s.play({ key, repeat: a.mode === 'curl' || a.mode === 'hurt' || a.mode === 'down' ? 0 : -1 }, true);
    }
    if (flies && a.mode !== 'flee' && Math.random() < 0.002) s.play({ key, repeat: -1 }, false);
  }

  // ------------------------------------------------------------------ butterflies, fireflies, bees

  private syncCritters(list: Critter[], want: number, view: Phaser.Geom.Rectangle, time: number, delta: number, kind: 'butterfly' | 'firefly'): void {
    while (list.length > want) {
      const c = list.pop()!;
      c.sprite.destroy();
      c.light?.destroy();
    }
    while (list.length < want) {
      const sheet = kind === 'firefly' ? 'wild/firefly' : 'wild/butterflies';
      if (!this.scene.textures.exists(textureKey.character(sheet))) return;
      const sprite = this.scene.add.sprite(0, 0, textureKey.character(sheet)).setAlpha(0);
      const row = kind === 'firefly' ? 'fly' : BUTTERFLIES[Math.floor(Math.random() * BUTTERFLIES.length)]!;
      if (this.scene.anims.exists(`${sheet}.${row}`)) sprite.play(`${sheet}.${row}`);
      let light: Phaser.GameObjects.Image | null = null;
      if (kind === 'firefly' && this.scene.textures.exists(textureKey.spriteLight('wild/firefly'))) {
        light = this.scene.add.image(0, 0, textureKey.spriteLight('wild/firefly'), 0).setBlendMode(Phaser.BlendModes.ADD).setDepth(DEPTH.lights);
        sprite.setDepth(DEPTH.lights);
      }
      const c: Critter = { sprite, light, cx: 0, cy: 0, phase: Math.random() * 10, speed: 0.6 + Math.random() * 0.6, life: 0 };
      this.place(c, view);
      list.push(c);
    }
    for (const c of list) {
      c.life += delta;
      const t = time / 1000;
      const x = c.cx + Math.sin(t * c.speed + c.phase) * 26 + Math.sin(t * c.speed * 2.3 + c.phase * 2) * 8;
      const y = c.cy + Math.cos(t * c.speed * 0.8 + c.phase) * 14 - (kind === 'butterfly' ? 10 : 6);
      c.sprite.setPosition(Math.round(x), Math.round(y));
      if (kind === 'butterfly') {
        c.sprite.setDepth(DEPTH.objects + y + 24);
        c.sprite.setFlipX(Math.cos(t * c.speed + c.phase) < 0);
      }
      const glow = kind === 'firefly' ? 0.35 + 0.65 * Math.max(0, Math.sin(t * 2.2 + c.phase * 3)) : 1;
      c.sprite.setAlpha(Math.min(1, c.life / 800) * glow);
      c.light?.setPosition(Math.round(x), Math.round(y)).setAlpha(Math.min(1, c.life / 800) * glow);
      // out of sight: it flies somewhere else in view
      if (!Phaser.Geom.Rectangle.Contains(Phaser.Geom.Rectangle.Inflate(Phaser.Geom.Rectangle.Clone(view), 80, 80), c.cx, c.cy)) this.place(c, view);
    }
  }

  private place(c: Critter, view: Phaser.Geom.Rectangle): void {
    c.cx = view.x + 20 + Math.random() * Math.max(1, view.width - 40);
    c.cy = view.y + 20 + Math.random() * Math.max(1, view.height - 40);
    c.life = 0;
  }

  private syncBees(time: number): void {
    const cfg = this.sim.content.bees;
    const types = new Set([cfg.hive.active, cfg.hive.full, cfg.wildHive.object]);
    const view = this.scene.cameras.main.worldView;
    const alive = new Set<number>();
    const tex = textureKey.character('wild/bee');
    if (!this.scene.textures.exists(tex)) return;
    const night = this.sim.state.time.minute >= 1200 || this.sim.state.time.minute < 330;
    const rev = this.sim.state.world.rev;
    if (this.hives.rev !== rev) {
      const list = [];
      for (const o of this.sim.state.world.maps[this.mapId]?.objects ?? []) if (types.has(o.type)) list.push({ id: o.id, x: o.x, y: o.y, wild: o.type === cfg.wildHive.object });
      this.hives = { rev, list };
    }
    if (!night)
      for (const o of this.hives.list) {
        if (!Phaser.Geom.Rectangle.Contains(view, o.x, o.y - 16)) continue;
        alive.add(o.id);
        let list = this.bees.get(o.id);
        if (!list) {
          list = Array.from({ length: BEES_PER_HIVE }, () => {
            const b = this.scene.add.sprite(o.x, o.y, tex);
            if (this.scene.anims.exists('wild/bee.fly')) b.play({ key: 'wild/bee.fly', startFrame: Math.floor(Math.random() * 2) });
            return b;
          });
          this.bees.set(o.id, list);
        }
        const top = o.wild ? 30 : 20;
        list.forEach((b, i) => {
          const t = time / 1000 + i * 2.1;
          const x = o.x + Math.sin(t * 1.7) * (10 + i * 4) + Math.sin(t * 5.3) * 2;
          const y = o.y - top + Math.cos(t * 2.3) * 7;
          b.setPosition(Math.round(x), Math.round(y)).setDepth(DEPTH.objects + o.y + 2);
          b.setFlipX(Math.cos(t * 1.7) < 0);
        });
      }
    for (const [id, list] of this.bees) {
      if (alive.has(id)) continue;
      list.forEach((b) => b.destroy());
      this.bees.delete(id);
    }
  }

  // ------------------------------------------------------------------ the sky over surprises

  private syncRainbows(time: number): void {
    const alive = new Set<number>();
    for (const a of this.sim.state.surprises.active) {
      if (a.mapId !== this.mapId || this.sim.content.surprises.get(a.id)?.sky !== 'rainbow') continue;
      let g = this.rainbows.get(a.objectId);
      if (!g) {
        const o = this.sim.state.world.maps[this.mapId]?.objects.find((x) => x.id === a.objectId);
        if (!o) continue;
        g = drawRainbow(this.scene, o.x, o.y - 6);
        this.rainbows.set(o.id, g);
      }
      alive.add(a.objectId);
      // it shimmers a little
      g.setAlpha(0.8 + 0.2 * Math.sin(time / 900));
    }
    for (const [id, g] of this.rainbows) {
      if (alive.has(id)) continue;
      this.scene.tweens.add({ targets: g, alpha: 0, duration: 1200, onComplete: () => g.destroy() });
      this.rainbows.delete(id);
    }
  }

  // ------------------------------------------------------------------ eagle and fog

  private syncEagle(time: number, minute: number, rain: boolean, view: Phaser.Geom.Rectangle): void {
    const tex = textureKey.character('wild/eagle-soar');
    if (!this.eagle && time > this.eagleAt && !rain && minute > 480 && minute < 1080 && this.scene.textures.exists(tex)) {
      // its shadow glides across the ground, under the trees' crowns
      const fromLeft = Math.random() < 0.5;
      const y = view.y + view.height * (0.25 + Math.random() * 0.5);
      this.eagle = this.scene.add.sprite(fromLeft ? view.x - 60 : view.right + 60, y, tex).setTint(0x000000).setAlpha(0.18).setDepth(DEPTH.shadows + 1).setFlipX(!fromLeft);
      if (this.scene.anims.exists('wild/eagle-soar.soar')) this.eagle.play('wild/eagle-soar.soar');
      this.scene.tweens.add({
        targets: this.eagle,
        x: fromLeft ? view.right + 60 : view.x - 60,
        y: y + (Math.random() - 0.5) * 80,
        duration: 7000,
        onComplete: () => {
          this.eagle?.destroy();
          this.eagle = null;
        },
      });
      this.eagleAt = time + 45_000 + Math.random() * 60_000;
    }
  }

  private syncFog(minute: number, view: Phaser.Geom.Rectangle, delta: number, time: number): void {
    // thickest at dawn, gone by mid-morning
    const strength = this.opts.fog * (minute <= 420 ? 1 : minute >= 570 ? 0 : 1 - (minute - 420) / 150) * (this.sim.state.weather.today === 'rain' ? 1.2 : 1);
    if (strength <= 0.01) {
      this.fog = [];
      this.fogLayer?.setVisible(false);
      return;
    }
    while (this.fog.length < 24) {
      const f: Fog = { x: 0, y: 0, rx: 0, ry: 0, wet: false, vx: 4 + Math.random() * 5, life: 0 };
      this.placeFog(f, view);
      // the first banks are already there when the map appears
      f.life = 3000;
      this.fog.push(f);
    }
    const margin = Phaser.Geom.Rectangle.Inflate(Phaser.Geom.Rectangle.Clone(view), FOG_MARGIN * 0.8, FOG_MARGIN * 0.8);
    for (const f of this.fog) {
      f.life += delta;
      f.x += (f.vx * delta) / 1000;
      if (!Phaser.Geom.Rectangle.Contains(margin, f.x, f.y)) this.placeFog(f, view);
    }
    const d = this.fogDrawn;
    const moved = Math.abs(view.x - d.x) > FOG_MARGIN / 2 || Math.abs(view.y - d.y) > FOG_MARGIN / 2;
    if (moved || time - d.at >= FOG_REDRAW_MS) this.drawFog(view, strength, time);
  }

  /** Paints every bank into the small fog canvas, which then stays put in the world until the next redraw. */
  private drawFog(view: Phaser.Geom.Rectangle, strength: number, time: number): void {
    const scene = this.scene;
    let tex = scene.textures.exists(FOG_KEY) ? (scene.textures.get(FOG_KEY) as Phaser.Textures.CanvasTexture) : null;
    if (!tex) {
      tex = scene.textures.createCanvas(FOG_KEY, FOG_W, FOG_H)!;
      tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
    }
    const ox = Math.floor(view.x - FOG_MARGIN);
    const oy = Math.floor(view.y - FOG_MARGIN);
    const g = tex.getContext();
    g.clearRect(0, 0, FOG_W, FOG_H);
    for (const f of this.fog) {
      const a = Math.min(1, f.life / 3000) * Math.min(0.9, strength * (f.wet ? 0.75 : 0.4));
      const cx = (f.x - ox) / FOG_DOWN;
      const cy = (f.y - oy) / FOG_DOWN;
      const r = f.rx / FOG_DOWN;
      g.save();
      g.translate(cx, cy);
      g.scale(1, f.ry / f.rx);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
      grad.addColorStop(0, `rgba(236,240,236,${a.toFixed(3)})`);
      grad.addColorStop(1, 'rgba(236,240,236,0)');
      g.fillStyle = grad;
      g.fillRect(-r, -r, r * 2, r * 2);
      g.restore();
    }
    tex.refresh();
    this.fogLayer ??= scene.add.image(0, 0, FOG_KEY).setOrigin(0).setDepth(DEPTH.rain - 2);
    this.fogLayer.setPosition(ox, oy).setScale(FOG_DOWN).setVisible(true);
    this.fogDrawn = { at: time, x: view.x, y: view.y, strength };
  }

  /** A fog bank somewhere in view, more often over and by the water. */
  private placeFog(f: Fog, view: Phaser.Geom.Rectangle): void {
    for (let i = 0; i < 6; i++) {
      f.x = view.x - 40 + Math.random() * (view.width + 80);
      f.y = view.y - 20 + Math.random() * (view.height + 40);
      f.wet = this.wetNear(f.x, f.y);
      if (f.wet || Math.random() < 0.3) break;
    }
    f.rx = 60 + Math.random() * 50;
    f.ry = f.rx * (0.35 + Math.random() * 0.2);
    f.life = 0;
  }

  private wetNear(x: number, y: number): boolean {
    if (!this.sim.maps.has(this.mapId)) return false;
    const map = this.sim.maps.get(this.mapId);
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) if (isWater(map, tx + dx, ty + dy)) return true;
    return false;
  }
}

const RAINBOW = [0xe05a4a, 0xf09a3a, 0xf2d64a, 0x6cbf5a, 0x4a9ad8, 0x5a5ac8, 0x9a5ac0];

/** A rainbow arching over the sky, its right foot on (x, y), fading out toward both feet. */
function drawRainbow(scene: Phaser.Scene, x: number, y: number): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics().setDepth(DEPTH.rain - 3);
  const radius = 150;
  const cx = x - radius;
  const steps = 48;
  RAINBOW.forEach((colour, band) => {
    const r = radius - band * 3;
    for (let i = 0; i < steps; i++) {
      const a0 = Math.PI + (i / steps) * Math.PI;
      const a1 = Math.PI + ((i + 1) / steps) * Math.PI;
      const mid = (i + 0.5) / steps;
      const feet = Math.min(1, Math.min(mid, 1 - mid) / 0.22);
      g.lineStyle(3, colour, 0.4 * feet);
      g.beginPath();
      g.arc(cx + band * 3, y, r, a0, a1);
      g.strokePath();
    }
  });
  return g;
}
