import type Phaser from 'phaser';
import { enemyDefOf, enemyLook, type Enemy, type Simulation } from '../sim';
import type { EnemyDef } from '../content';
import { textureKey, type CharacterSheet } from './assets';
import { DEPTH } from './config';

interface EnemyView {
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Ellipse;
  bar: Phaser.GameObjects.Rectangle;
  barBack: Phaser.GameObjects.Rectangle;
  alert: Phaser.GameObjects.Image | null;
  flashUntil: number;
  sheet: string;
  /** Last position and smoothed movement, for which way it faces. */
  last?: { x: number; y: number };
  move: { x: number; y: number };
}

/**
 * Enemies and things in flight on the shown map: poses by what each enemy does (it flashes while it
 * gets ready to attack, the warning to read), a "!" when it notices the farmer, a small health bar
 * once hurt, and the body fading after death. Stones and arrows fly as small sprites.
 */
export class EnemiesView {
  private views = new Map<number, EnemyView>();
  private shots = new Map<number, Phaser.GameObjects.Image>();
  /** v0.4 stage 5: a spider's web glob in flight, by the spider's id. */
  private globs = new Map<number, Phaser.GameObjects.Image>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
    private readonly mapId: string,
  ) {}

  destroy(): void {
    for (const v of this.views.values()) this.drop(v);
    this.views.clear();
    for (const s of this.shots.values()) s.destroy();
    this.shots.clear();
    for (const g of this.globs.values()) g.destroy();
    this.globs.clear();
  }

  /** A flash of white (hit) for an enemy. */
  flash(id: number, ms = 120): void {
    const v = this.views.get(id);
    if (v) v.flashUntil = this.scene.time.now + ms;
  }

  alerted(id: number): void {
    const v = this.views.get(id);
    if (!v || !this.scene.textures.exists(textureKey.ui('alert'))) return;
    v.alert?.destroy();
    v.alert = this.scene.add.image(v.sprite.x, v.sprite.y - v.sprite.height - 2, textureKey.ui('alert')).setDepth(DEPTH.rain - 1).setOrigin(0.5, 1);
    const a = v.alert;
    this.scene.tweens.add({ targets: a, y: a.y - 4, duration: 180, yoyo: true, onComplete: () => this.scene.time.delayedCall(250, () => (a.destroy(), v.alert === a && (v.alert = null))) });
  }

  sync(time: number): void {
    const seen = new Set<number>();
    for (const e of this.sim.state.enemies.actors) {
      if (e.mapId !== this.mapId) continue;
      // a boss in a later phase (v0.4 stage 6), in another form (stage 5) or at peace looks different
      const def = enemyDefOf(this.sim.content, e);
      const look = enemyLook(this.sim.content, e);
      if (!def || !look) continue;
      const sheet = this.scene.registry.get(`sheet:${look.sprite}`) as CharacterSheet | undefined;
      if (!sheet || !this.scene.textures.exists(textureKey.character(look.sprite))) continue;
      seen.add(e.id);
      let v = this.views.get(e.id);
      if (!v) {
        const sprite = this.scene.add.sprite(e.x, e.y, textureKey.character(look.sprite)).setOrigin(0.5, 1).setAlpha(0);
        this.scene.tweens.add({ targets: sprite, alpha: 1, duration: 300 });
        v = {
          sprite,
          shadow: this.scene.add.ellipse(e.x, e.y, Math.max(6, sheet.frame[0] * 0.5), def.flies ? 3 : 4, 0x20150d, def.flies ? 0.18 : 0.28).setDepth(DEPTH.shadows),
          barBack: this.scene.add.rectangle(0, 0, 14, 3, 0x2a1a10, 0.85).setOrigin(0.5).setVisible(false),
          bar: this.scene.add.rectangle(0, 0, 12, 1, 0xd04030).setOrigin(0, 0.5).setVisible(false),
          alert: null,
          flashUntil: 0,
          sheet: look.sprite,
          move: { x: 0, y: 0 },
        };
        this.views.set(e.id, v);
      }
      if (v.sheet !== look.sprite) {
        // it changed phase or form, or kneels at peace: the other sheet, its shadow resized
        v.sheet = look.sprite;
        v.sprite.anims.stop();
        v.sprite.setTexture(textureKey.character(look.sprite), 0);
        v.shadow.setSize(Math.max(6, sheet.frame[0] * 0.5), def.flies ? 3 : 4);
      }
      // an attack of its own may have its own poses (a bear rears up before a swipe)
      const atk = (e.attackIx ?? -1) >= 0 ? def.attacks[e.attackIx!] : undefined;
      this.pose(v, e, { ...look.rows, windup: atk?.rows.windup ?? look.rows.windup, attack: atk?.rows.attack ?? look.rows.attack }, time);
      // a roosting bat hangs still and higher up
      const lift = e.mode === 'roost' ? 18 : def.flies ? 10 + Math.round(Math.sin(time / 120 + e.id) * 1.5) : 0;
      const x = Math.round(e.x);
      const y = Math.round(e.y);
      v.sprite.setPosition(x, y - lift).setDepth(DEPTH.objects + y + (def.flies ? 20 : 0));
      v.shadow.setPosition(x, y - 1).setVisible((e.mode !== 'dead' || v.sprite.alpha > 0.3) && e.mode !== 'mist');
      // v0.4 stage 4: in mist it is a faint shimmer; a calmed ghost fades at the end
      // (under water nothing shows; rising out of it, it comes up clear)
      if (e.mode === 'mist') v.sprite.setAlpha(def.boss?.mist?.water ? 0 : 0.18 + 0.08 * Math.sin(time / 90));
      else if (e.mode === 'emerge' && def.boss?.mist?.exposed) v.sprite.setAlpha(Math.min(1, 0.35 + (1 - e.timer / def.boss.mist.exposed) * 1.3));
      else if (e.mode === 'calm' && def.boss?.fade) v.sprite.setAlpha(Math.max(0, Math.min(0.85, e.timer / 1.2)));
      else if (e.mode !== 'dead' && v.sprite.alpha < 1 && !this.scene.tweens.isTweening(v.sprite)) v.sprite.setAlpha(1);
      // the warning: it flashes while getting ready; and a white flash when hit
      const warn = e.mode === 'windup' && Math.floor(time / 90) % 2 === 0;
      if (time < v.flashUntil || warn) v.sprite.setTintFill(warn ? 0xfff2c0 : 0xffffff);
      else v.sprite.clearTint();
      // health bar once hurt (a boss has its own, on the screen)
      const hurt = e.hp < def.hp && e.mode !== 'dead' && !def.boss;
      const top = y - lift - v.sprite.height - 3;
      v.barBack.setVisible(hurt).setPosition(x, top).setDepth(DEPTH.rain - 2);
      v.bar.setVisible(hurt).setPosition(x - 6, top).setDepth(DEPTH.rain - 1).setSize(Math.max(1, Math.round((12 * e.hp) / def.hp)), 1);
      if (v.alert) v.alert.setPosition(x, top - 2);
      if (e.mode === 'dead' && v.sprite.alpha === 1) this.scene.tweens.add({ targets: [v.sprite, v.shadow], alpha: 0, delay: 350, duration: 400 });
    }
    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      this.views.delete(id);
      this.drop(v);
    }
    this.syncShots();
    this.syncGlobs();
  }

  /** v0.4 stage 5: a spider's spit flies out along its aim, as far as the attack has come. */
  private syncGlobs(): void {
    const seen = new Set<number>();
    const key = textureKey.sprite('deepcave/web-glob');
    for (const e of this.sim.state.enemies.actors) {
      if (e.mapId !== this.mapId || e.mode !== 'attack' || e.landed) continue;
      const def = this.sim.content.enemies.byId.get(e.type);
      const atk = def && (e.attackIx ?? -1) >= 0 ? def.attacks[e.attackIx!] : def?.attack;
      if (!def || atk?.kind !== 'spit' || !this.scene.textures.exists(key)) continue;
      seen.add(e.id);
      const progress = 1 - Math.max(0, e.timer) / atk.active;
      const x = e.x + e.dir.x * atk.range * progress;
      const y = e.y - def.radius + e.dir.y * atk.range * progress;
      let g = this.globs.get(e.id);
      if (!g) {
        g = this.scene.add.image(x, y, key);
        this.globs.set(e.id, g);
      }
      g.setPosition(Math.round(x), Math.round(y)).setDepth(DEPTH.objects + y + 12).setRotation(progress * 6);
    }
    for (const [id, g] of this.globs) {
      if (seen.has(id)) continue;
      this.globs.delete(id);
      g.destroy();
    }
  }

  private pose(v: EnemyView, e: Enemy, rows: EnemyDef['rows'], time: number): void {
    const moving = e.mode === 'wander' || e.mode === 'approach' || e.mode === 'leave' || e.mode === 'circle' || e.mode === 'recoil';
    const def = this.sim.content.enemies.byId.get(e.type);
    const fading = e.mode === 'calm' && !!def?.boss?.fade && e.timer < 1.2 && !def.boss.peace;
    const row =
      e.mode === 'dead' ? (rows.dust ?? rows.dead ?? rows.idle)
      : e.mode === 'roost' ? (rows.sleep ?? rows.idle)
      : e.mode === 'change' ? (rows.change ?? rows.idle)
      : e.mode === 'scatter' ? (rows.walk ?? rows.idle)
      : e.mode === 'recover' && rows.recover ? rows.recover
      : fading ? (rows.dead ?? rows.calm ?? rows.idle)
      : e.mode === 'recoil' ? (rows.recoil ?? rows.hit ?? rows.idle)
      : e.mode === 'hold' ? (rows.hold ?? rows.attack ?? rows.idle)
      : e.mode === 'mist' ? (rows.mist ?? rows.idle)
      : e.mode === 'call' || e.mode === 'phase' ? (rows.call ?? rows.idle)
      : e.mode === 'leave' && rows.flee ? rows.flee
      : e.mode === 'alert' && rows.alert ? rows.alert
      : e.mode === 'calm' ? (rows.calm ?? rows.dead ?? rows.idle)
      : e.mode === 'tired' ? (rows.tired ?? rows.idle)
      : e.mode === 'hurt' ? (rows.hit ?? rows.idle)
      : e.mode === 'windup' ? (rows.windup ?? rows.idle)
      : e.mode === 'attack' ? (rows.attack ?? rows.walk ?? rows.idle)
      : moving ? (rows.walk ?? rows.idle)
      : e.mode === 'idle' && rows.eat && (e.id + Math.floor(time / 3000)) % 3 === 0 ? rows.eat
      : rows.idle;
    // a sheet that has them (the bear) turns its side rows towards the viewer or away when it goes
    // mostly up or down: <row>-down / <row>-up in place of <row>-right
    let key = `${v.sheet}.${row}`;
    let side = true;
    if (row.endsWith('-right')) {
      const h = this.heading(v, e);
      if (Math.abs(h.y) > Math.abs(h.x) * 1.15) {
        const turned = `${v.sheet}.${row.slice(0, -'-right'.length)}-${h.y > 0 ? 'down' : 'up'}`;
        if (this.scene.anims.exists(turned)) {
          key = turned;
          side = false;
        }
      }
    }
    const s = v.sprite;
    // side rows face right and are mirrored for the left; turned rows are not
    s.setFlipX(side && e.facing === 'left');
    const once =
      e.mode === 'dead' ||
      e.mode === 'hurt' ||
      (e.mode === 'calm' && !def?.boss?.peace) ||
      e.mode === 'alert' ||
      e.mode === 'call' ||
      e.mode === 'change' ||
      (e.mode === 'recover' && !!rows.recover);
    if (s.anims.currentAnim?.key !== key && this.scene.anims.exists(key)) s.play({ key, repeat: once ? 0 : -1 }, true);
  }

  /** Which way it goes: its attack's line while it attacks, else its own movement, else towards the farmer. */
  private heading(v: EnemyView, e: Enemy): { x: number; y: number } {
    const last = v.last ?? { x: e.x, y: e.y };
    v.last = { x: e.x, y: e.y };
    if (e.mode === 'windup' || e.mode === 'attack') return e.dir;
    const mx = e.x - last.x;
    const my = e.y - last.y;
    if (Math.hypot(mx, my) > 0.05) {
      v.move = { x: v.move.x * 0.7 + mx * 0.3, y: v.move.y * 0.7 + my * 0.3 };
      return v.move;
    }
    const p = this.sim.state.player;
    return { x: p.x - e.x, y: p.y - e.y };
  }

  private syncShots(): void {
    const seen = new Set<number>();
    for (const p of this.sim.state.combat.projectiles) {
      if (p.mapId !== this.mapId) continue;
      seen.add(p.id);
      let img = this.shots.get(p.id);
      if (!img) {
        const tex = this.sim.content.weapons.byItem.get(p.weapon)?.ammo === 'item.stone' ? 'weapons/stone' : 'weapons/arrow';
        if (!this.scene.textures.exists(textureKey.sprite(tex))) continue;
        img = this.scene.add.image(p.x, p.y, textureKey.sprite(tex)).setRotation(Math.atan2(p.vy, p.vx));
        this.shots.set(p.id, img);
      }
      img.setPosition(Math.round(p.x), Math.round(p.y)).setDepth(DEPTH.objects + p.y + 12);
    }
    for (const [id, img] of this.shots) {
      if (seen.has(id)) continue;
      this.shots.delete(id);
      img.destroy();
    }
  }

  private drop(v: EnemyView): void {
    v.sprite.destroy();
    v.shadow.destroy();
    v.bar.destroy();
    v.barBack.destroy();
    v.alert?.destroy();
  }
}
