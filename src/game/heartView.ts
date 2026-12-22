import Phaser from 'phaser';
import { areaAt, enemyDefOf, ieleRing, placePosition, regionShape, type Simulation } from '../sim';
import { playSfx, type AudioDirector } from './audio';
import { textureKey } from './assets';
import { DEPTH, REG } from './config';

/** Character sheets of the heart of the Codru the boot scene loads besides the enemies' own. */
export const HEART_SHEETS = ['enemy/iele', 'enemy/muma-root', 'enemy/muma-wisp', 'people/grandfather'];
/** Single pictures it loads: the glowing ring, the people coming out of the mist. */
export const HEART_IMAGES = ['places/iele-ring-glow', 'people/villagers-mist'];

const TILE = 16;
/** The old forest's own shade over the world (a dark green), this strong at most. */
const FOREST_SHADE = 0x0c1a10;
const FOREST_SHADE_ALPHA = 0.28;
/** A soft puff of mist, drawn once: many of them make the band of mist round the old forest. */
const MIST = 'fx:heart-mist';

interface Wisp {
  img: Phaser.GameObjects.Sprite;
  vx: number;
  vy: number;
  life: number;
}

/** What the world scene lends the view: the interface's ending words and the farmer to follow again. */
export interface HeartHost {
  playEnding(done: () => void): boolean;
  player(): Phaser.GameObjects.GameObject | null;
}

/**
 * The heart of the Codru on screen (v0.4 stage 6): the iele dancing round their ring at night (the ring glows
 * while they do), the marks where Muma Pădurii's roots will burst and the roots coming up, green wisps when
 * she calls or finds peace, the old forest's shade, the mist turning the farmer back, and the ending: the
 * camera goes to the stones, the people come out of the mist, grandfather far off; the words come from the
 * interface.
 */
export class HeartView {
  private iele: Phaser.GameObjects.Sprite[] = [];
  private glow: Phaser.GameObjects.Image | null = null;
  private marks = new Map<string, Phaser.GameObjects.Sprite | Phaser.GameObjects.Ellipse>();
  private wisps: Wisp[] = [];
  private shade: Phaser.GameObjects.Rectangle;
  private shadeAlpha = 0;
  private subs: (() => void)[] = [];
  private ending: { at: number; playing: boolean } | null = null;
  private cast: Phaser.GameObjects.GameObject[] = [];
  private lastBeckon = 0;
  private mist: Phaser.GameObjects.Image[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
    private readonly mapId: string,
    private readonly host: HeartHost,
  ) {
    const cam = scene.cameras.main;
    if (!scene.textures.exists(MIST)) {
      const size = 56;
      const tex = scene.textures.createCanvas(MIST, size, size)!;
      const c = tex.getContext();
      const grad = c.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(226,230,236,0.9)');
      grad.addColorStop(0.55, 'rgba(214,220,228,0.45)');
      grad.addColorStop(1, 'rgba(200,206,216,0)');
      c.fillStyle = grad;
      c.fillRect(0, 0, size, size);
      tex.refresh();
    }
    this.shade = scene.add.rectangle(0, 0, cam.width * 4, cam.height * 4, FOREST_SHADE, 0).setOrigin(0.5).setScrollFactor(0).setDepth(DEPTH.night - 1);
    const ev = sim.events;
    const content = sim.content;
    const muma = content.heart?.ending.boss;
    this.subs = [
      ev.on('mistTurned', () => {
        cam.flash(500, 220, 224, 232);
        playSfx(scene, 'sfx_mist', 0.8);
      }),
      ev.on('mistParted', () => {
        playSfx(scene, 'sfx_green_light', 0.7);
        const p = sim.state.player;
        this.burst(p.x, p.y - 14, 10);
      }),
      ev.on('candleBlessed', () => playSfx(scene, 'sfx_task', 0.6)),
      ev.on('ieleCaught', () => {
        playSfx(scene, 'sfx_iele', 0.9);
        cam.shake(200, 0.003);
      }),
      ev.on('ieleStruggled', () => cam.shake(60, 0.002)),
      ev.on('ieleWarded', () => playSfx(scene, 'sfx_iele', 0.5)),
      ev.on('ieleBlessed', () => {
        playSfx(scene, 'sfx_green_light', 0.9);
        const r = ieleRing(sim);
        if (r) this.burst(r.x, r.y - 10, 18, 0xffffff);
      }),
      ev.on('enemyAttack', (e) => {
        if (e.kind === 'roots') {
          playSfx(scene, 'sfx_roots', 0.8);
          cam.shake(140, 0.003);
        } else if (e.kind === 'slam') {
          playSfx(scene, 'sfx_bear', 0.6);
          cam.shake(220, 0.007);
        }
      }),
      ev.on('bossPhase', (e) => {
        if (e.enemy !== muma) return;
        playSfx(scene, 'sfx_roots', 1);
        cam.shake(500, 0.006);
        this.burst(e.x, e.y - 30, 16);
        const ph = content.enemies.byId.get(e.enemy)?.boss?.phases[e.phase - 1];
        if (ph?.music) (scene.registry.get(REG.audio) as AudioDirector | undefined)?.setBossMusic(ph.music);
      }),
      ev.on('bossCalled', (e) => {
        if (e.enemy !== muma) return;
        const m = sim.state.enemies.actors.find((a) => a.id === e.id);
        if (m) this.burst(m.x, m.y - 34, 8);
      }),
      ev.on('bossEnded', (e) => e.beaten && !!content.enemies.byId.get(e.enemy)?.boss?.peace && playSfx(scene, 'sfx_green_light', 1)),
      ev.on('endingStarted', () => (this.ending = { at: scene.time.now + (content.heart?.ending.delay ?? 0) * 1000, playing: false })),
    ];
    // a game loaded while the ending was due: it plays again
    if (sim.state.heart?.ending === 'playing') this.ending = { at: scene.time.now + 1200, playing: false };
  }

  destroy(): void {
    this.subs.forEach((off) => off());
    for (const s of this.iele) s.destroy();
    this.iele = [];
    this.glow?.destroy();
    for (const m of this.marks.values()) m.destroy();
    this.marks.clear();
    for (const w of this.wisps) w.img.destroy();
    this.wisps = [];
    this.shade.destroy();
    for (const m of this.mist) m.destroy();
    this.mist = [];
    for (const c of this.cast) c.destroy();
    if (this.ending?.playing) this.sim.dispatch({ type: 'resume', reason: 'ending' });
  }

  sync(time: number, delta: number): void {
    if (this.sim.state.player.mapId !== this.mapId) return;
    this.syncIele(time);
    this.syncRoots(time);
    this.syncWisps(time, delta);
    this.syncShade();
    this.syncMist(time);
    this.syncEnding(time);
  }

  // ------------------------------------------------------------------ the band of mist

  /** A puff of mist over every tile of the band on screen, drifting and breathing. */
  private syncMist(time: number): void {
    const of = regionShape(this.sim.content, this.mapId, this.sim.state.seed)?.oldForest;
    if (!of) return;
    const wv = this.scene.cameras.main.worldView;
    const x0 = Math.floor(wv.x / TILE) - 2;
    const y0 = Math.floor(wv.y / TILE) - 2;
    const x1 = Math.ceil((wv.x + wv.width) / TILE) + 2;
    const y1 = Math.ceil((wv.y + wv.height) / TILE) + 3;
    let n = 0;
    if (of.near(x0, y0, 80) || of.near(x1, y1, 80))
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          if (!of.inMist(x, y)) continue;
          let img = this.mist[n];
          if (!img) this.mist.push((img = this.scene.add.image(0, 0, MIST).setDepth(DEPTH.rain - 3)));
          n++;
          const k = (x * 73856093) ^ (y * 19349663);
          const ph = (k % 1000) / 159;
          img
            .setVisible(true)
            .setPosition(x * TILE + 8 + Math.sin(time / 2300 + ph) * 5, y * TILE + 6 + Math.cos(time / 3100 + ph) * 3)
            .setScale(0.9 + 0.25 * Math.sin(time / 1700 + ph))
            .setAlpha(0.32 + 0.12 * Math.sin(time / 1300 + ph * 2));
        }
    for (let i = n; i < this.mist.length; i++) this.mist[i]!.setVisible(false);
  }

  // ------------------------------------------------------------------ the iele

  private syncIele(time: number): void {
    const list = this.sim.state.heart?.iele ?? [];
    const s = this.scene;
    const sheet = 'enemy/iele';
    const ok = s.textures.exists(textureKey.character(sheet));
    while (ok && this.iele.length < list.length) {
      const spr = s.add.sprite(0, 0, textureKey.character(sheet)).setOrigin(0.5, 1).setAlpha(0);
      s.tweens.add({ targets: spr, alpha: 0.9, duration: 700 });
      this.iele.push(spr);
    }
    while (this.iele.length > list.length) this.iele.pop()!.destroy();
    let beckon = false;
    list.forEach((d, i) => {
      const spr = this.iele[i];
      if (!spr) return;
      // they shine in the dark: over the night's tint
      spr.setPosition(Math.round(d.x), Math.round(d.y + 6)).setDepth(DEPTH.lights + 1 + d.y / 10000);
      const row = `${sheet}.${d.mode}`;
      if (spr.anims.currentAnim?.key !== row && s.anims.exists(row)) spr.play({ key: row, repeat: d.mode === 'vanish' ? 0 : -1 });
      // they turn as they go round
      const prev = spr.getData('x') as number | undefined;
      if (prev !== undefined && Math.abs(d.x - prev) > 0.05) spr.setFlipX(d.x < prev);
      spr.setData('x', d.x);
      if (d.mode === 'beckon') beckon = true;
    });
    if (beckon && time - this.lastBeckon > 6000) {
      this.lastBeckon = time;
      playSfx(s, 'sfx_iele', 0.4);
    }
    // the ring glows while they dance (over the night tint, so it shows in the dark)
    const ring = ieleRing(this.sim);
    const on = list.length > 0 && !!ring && ring.mapId === this.mapId;
    if (on && !this.glow && ring && s.textures.exists(textureKey.sprite('places/iele-ring-glow'))) {
      this.glow = s.add.image(ring.x, ring.y + 12, textureKey.sprite('places/iele-ring-glow')).setOrigin(0.5, 1).setDepth(DEPTH.lights).setBlendMode(Phaser.BlendModes.SCREEN).setAlpha(0);
      s.tweens.add({ targets: this.glow, alpha: 0.6, duration: 1200 });
    } else if (!on && this.glow) {
      const g = this.glow;
      this.glow = null;
      s.tweens.add({ targets: g, alpha: 0, duration: 900, onComplete: () => g.destroy() });
    }
  }

  // ------------------------------------------------------------------ roots

  private syncRoots(time: number): void {
    const s = this.scene;
    const seen = new Set<string>();
    for (const e of this.sim.state.enemies.actors) {
      if (e.mapId !== this.mapId || !e.marks?.length) continue;
      const def = enemyDefOf(this.sim.content, e);
      const atk = def && ((e.attackIx ?? -1) >= 0 && def.attacks[e.attackIx!] ? def.attacks[e.attackIx!]! : def.attack);
      const bursting = e.mode === 'attack';
      e.marks.forEach((m, i) => {
        const key = `${e.id}:${i}:${bursting ? 'b' : 'w'}`;
        seen.add(key);
        let o = this.marks.get(key);
        if (!o) {
          if (bursting && s.textures.exists(textureKey.character('enemy/muma-root'))) {
            const spr = s.add.sprite(m.x, m.y + 4, textureKey.character('enemy/muma-root'), 0).setOrigin(0.5, 1).setDepth(DEPTH.objects + m.y + 4);
            // the root rises through its frames
            const ms = Math.max(120, (atk?.active ?? 0.5) * 600);
            s.tweens.addCounter({ from: 0, to: 3, duration: ms, onUpdate: (tw) => spr.active && spr.setFrame(Math.round(tw.getValue() ?? 0)) });
            o = spr;
          } else {
            // the warning: a dark crack in the ground, rimmed green, pulsing
            const r = atk?.burst ?? 10;
            o = s.add.ellipse(m.x, m.y + 2, r * 1.7, r * 0.9, 0x24160c, 0.55).setDepth(DEPTH.flat + 0.2).setStrokeStyle(1, 0x7fd060, 0.8);
          }
          this.marks.set(key, o);
        }
        if (!bursting) o.setAlpha(0.45 + 0.35 * Math.sin(time / 70 + i));
      });
    }
    for (const [k, o] of this.marks)
      if (!seen.has(k)) {
        this.marks.delete(k);
        if (o instanceof Phaser.GameObjects.Sprite) s.tweens.add({ targets: o, alpha: 0, duration: 250, onComplete: () => o.destroy() });
        else o.destroy();
      }
  }

  // ------------------------------------------------------------------ green wisps

  private burst(x: number, y: number, n: number, tint?: number): void {
    const s = this.scene;
    if (!s.textures.exists(textureKey.character('enemy/muma-wisp'))) return;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const img = s.add.sprite(x, y, textureKey.character('enemy/muma-wisp'), i % 2).setDepth(DEPTH.lights).setBlendMode(Phaser.BlendModes.ADD);
      if (tint) img.setTint(tint);
      this.wisps.push({ img, vx: Math.cos(a) * 18, vy: Math.sin(a) * 10 - 14, life: 1.6 + (i % 3) * 0.3 });
    }
  }

  private syncWisps(time: number, delta: number): void {
    const dt = Math.min(0.1, delta / 1000);
    // green wisps while she calls; her light rises while she kneels at peace
    for (const e of this.sim.state.enemies.actors) {
      if (e.mapId !== this.mapId || e.type !== this.sim.content.heart?.ending.boss) continue;
      if ((e.mode === 'call' || e.mode === 'calm') && Math.random() < dt * 6) this.burst(e.x + (Math.random() - 0.5) * 20, e.y - 20 - Math.random() * 20, 1);
    }
    this.wisps = this.wisps.filter((w) => {
      w.life -= dt;
      w.img.x += w.vx * dt;
      w.img.y += w.vy * dt;
      w.vy -= 6 * dt;
      w.img.setAlpha(Math.max(0, Math.min(1, w.life)) * (0.75 + 0.25 * Math.sin(time / 90)));
      if (w.life > 0) return true;
      w.img.destroy();
      return false;
    });
  }

  // ------------------------------------------------------------------ the old forest's shade

  private syncShade(): void {
    const p = this.sim.state.player;
    const inside = areaAt(this.sim.content, this.mapId, this.sim.state.seed, { x: Math.floor(p.x / TILE), y: Math.floor((p.y - 1) / TILE) }) === 'oldForest';
    this.shadeAlpha += ((inside ? FOREST_SHADE_ALPHA : 0) - this.shadeAlpha) * 0.04;
    const cam = this.scene.cameras.main;
    this.shade.setPosition(cam.width / 2, cam.height / 2).setFillStyle(FOREST_SHADE, this.shadeAlpha).setVisible(this.shadeAlpha > 0.005);
  }

  // ------------------------------------------------------------------ the ending

  private syncEnding(time: number): void {
    const e = this.ending;
    if (!e || e.playing || time < e.at) return;
    if (this.sim.state.heart?.ending !== 'playing') {
      this.ending = null;
      return;
    }
    const s = this.scene;
    const sim = this.sim;
    e.playing = true;
    const finish = () => {
      for (const c of this.cast) s.tweens.add({ targets: c, alpha: 0, duration: 800, onComplete: () => c.destroy() });
      this.cast = [];
      audio?.setBossMusic(null);
      sim.dispatch({ type: 'resume', reason: 'ending' });
      sim.dispatch({ type: 'endingSeen' });
      this.ending = null;
      cam.pan(sim.state.player.x, sim.state.player.y - 10, 1000, 'Sine.easeInOut', false, (_c: Phaser.Cameras.Scene2D.Camera, progress: number) => {
        const player = this.host.player();
        if (progress >= 1 && player) cam.startFollow(player, true);
      });
    };
    sim.dispatch({ type: 'pause', reason: 'ending' });
    const audio = s.registry.get(REG.audio) as AudioDirector | undefined;
    audio?.setBossMusic('music_ending');
    const cam = s.cameras.main;
    // the stones, if the farmer is in their region; else where he stands
    const boss = sim.content.enemies.byId.get(sim.content.heart!.ending.boss)?.boss;
    const at = boss && placePosition(sim, boss.place);
    const here = at && at.mapId === this.mapId ? { x: at.x, y: at.y + 24 } : { x: sim.state.player.x, y: sim.state.player.y - 20 };
    cam.stopFollow();
    cam.pan(here.x, here.y, 1800, 'Sine.easeInOut');
    // the people come out of the mist behind the stones
    if (s.textures.exists(textureKey.sprite('people/villagers-mist')))
      for (const [dx, dy, delay] of [
        [-34, -40, 900],
        [22, -52, 1700],
        [-4, -28, 2500],
      ] as const) {
        const v = s.add.image(here.x + dx, here.y + dy, textureKey.sprite('people/villagers-mist')).setOrigin(0.5, 1).setAlpha(0).setDepth(DEPTH.lights);
        s.tweens.add({ targets: v, alpha: 0.95, y: v.y + 26, delay, duration: 5200, ease: 'Sine.easeOut' });
        this.cast.push(v);
      }
    // grandfather: a small figure far off in the mist, who stops a moment, then goes on
    if (s.textures.exists(textureKey.character('people/grandfather'))) {
      const g = s.add.sprite(here.x + 96, here.y - 70, textureKey.character('people/grandfather'), 0).setOrigin(0.5, 1).setAlpha(0).setScale(0.75).setDepth(DEPTH.lights).setTint(0xc8d0d8);
      s.tweens.add({ targets: g, alpha: 0.6, delay: 9000, duration: 2000 });
      s.tweens.add({ targets: g, alpha: 0, y: g.y - 18, delay: 17000, duration: 3500 });
      this.cast.push(g);
    }
    s.time.delayedCall(1200, () => this.burst(here.x, here.y - 30, 24));
    if (!this.host.playEnding(finish)) finish();
  }
}
