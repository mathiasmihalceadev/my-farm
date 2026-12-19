import type Phaser from 'phaser';
import type { Facing, FishingAction, Simulation } from '../sim';
import { textureKey } from './assets';

const TILE = 16;

/** Where the farmer's hands are and where the rod tip points while holding the line, relative to the feet. */
const GRIP: Record<Facing, { hand: [number, number]; tip: [number, number] }> = {
  right: { hand: [5, -11], tip: [18, -22] },
  left: { hand: [-5, -11], tip: [-18, -22] },
  down: { hand: [5, -10], tip: [12, -23] },
  up: { hand: [-4, -12], tip: [-9, -29] },
};
const ROD_DARK = 0x3a2414;
const ROD_LIGHT = 0x9a6a38;
const LINE = 0xece6d6;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * The rod, the line, the bobber, the "!" over the farmer's head and the splashes, drawn from the fishing
 * state. The rod is drawn in code over the farmer's standing frame until the farmer sheet has fishing rows
 * (a marked placeholder, docs/ASSETS.md).
 */
export class FishingFx {
  private readonly g: Phaser.GameObjects.Graphics;
  private readonly bobber: Phaser.GameObjects.Sprite;
  private readonly shadow: Phaser.GameObjects.Image;
  private readonly alert: Phaser.GameObjects.Image;
  private splashes: Phaser.GameObjects.Sprite[] = [];
  private lastSplash = 0;
  private alertStart = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
    private readonly depths: { objects: number; overlay: number },
  ) {
    this.g = scene.add.graphics();
    this.bobber = scene.add.sprite(0, 0, textureKey.sprite('fx/bobber'), 0).setVisible(false);
    this.shadow = scene.add.image(0, 0, textureKey.sprite('fx/fish-shadow')).setAlpha(0.3).setVisible(false);
    this.alert = scene.add.image(0, 0, textureKey.ui('alert')).setOrigin(0.5, 1).setVisible(false);
    if (!scene.anims.exists('fx.splash') && scene.textures.exists(textureKey.sprite('fx/splash')))
      scene.anims.create({ key: 'fx.splash', frames: scene.anims.generateFrameNumbers(textureKey.sprite('fx/splash'), { start: 0, end: 2 }), frameRate: 12 });
  }

  /** A splash ring on the water (landing, a fish fighting, the catch). */
  splash(x: number, y: number): void {
    if (!this.scene.anims.exists('fx.splash')) return;
    const s = this.scene.add.sprite(Math.round(x), Math.round(y) + 2, textureKey.sprite('fx/splash'), 0).setDepth(this.depths.objects + y - 8);
    s.play('fx.splash');
    s.once('animationcomplete', () => {
      s.destroy();
      this.splashes = this.splashes.filter((o) => o !== s);
    });
    this.splashes.push(s);
  }

  /** "!" over the farmer's head when a fish bites. */
  bite(time: number): void {
    this.alertStart = time;
  }

  /** Draws the frame; returns true while the line is out (the farmer then stands in the fishing pose). */
  sync(time: number, feet: { x: number; y: number }, mapId: string): boolean {
    const a = this.sim.state.fishing.action;
    this.g.clear();
    if (!a || a.mapId !== mapId) {
      this.bobber.setVisible(false);
      this.shadow.setVisible(false);
      this.alert.setVisible(false);
      return false;
    }
    const facing = this.sim.state.player.facing;
    const grip = GRIP[facing];
    const hand = { x: feet.x + grip.hand[0], y: feet.y + grip.hand[1] };
    const hold = { x: grip.tip[0] - grip.hand[0], y: grip.tip[1] - grip.hand[1] };
    const target = { x: a.tile.x * TILE + 8, y: a.tile.y * TILE + 10 };
    const castT = a.phase === 'casting' ? Math.min(1, a.elapsed / this.sim.content.fishing.rules.castSeconds) : 1;
    // the rod swings from over the shoulder to the front during the cast; it bends towards the fish while reeling
    const side = facing === 'left' ? -1 : 1;
    const back = castT < 0.45 ? -1.9 * side * (1 - castT / 0.45) : 0;
    let tip = rotate(hold, facing === 'up' || facing === 'down' ? back * 0.6 : back);
    if (a.phase === 'reeling') {
      const pull = { x: target.x - hand.x, y: target.y - hand.y };
      const len = Math.hypot(pull.x, pull.y) || 1;
      const jitter = Math.sin(time / 45) * 1.2;
      tip = { x: lerp(hold.x, (pull.x / len) * 14, 0.45) + jitter, y: lerp(hold.y, (pull.y / len) * 14, 0.45) + 3 };
    }
    const tipAt = { x: hand.x + tip.x, y: hand.y + tip.y };
    // behind the farmer when facing up
    const playerDepth = this.depths.objects + feet.y;
    this.g.setDepth(facing === 'up' ? playerDepth - 0.5 : playerDepth + 0.5);
    this.g.lineStyle(2, ROD_DARK, 1).lineBetween(hand.x, hand.y, tipAt.x, tipAt.y);
    this.g.lineStyle(1, ROD_LIGHT, 1).lineBetween(hand.x, hand.y - 0.5, tipAt.x, tipAt.y - 0.5);

    // the bobber flies in an arc during the second half of the cast, then floats
    let bob = target;
    let flying = false;
    if (a.phase === 'casting') {
      const f = Math.max(0, (castT - 0.45) / 0.55);
      flying = true;
      bob = { x: lerp(tipAt.x, target.x, f), y: lerp(tipAt.y, target.y, f) - Math.sin(f * Math.PI) * 18 };
    }
    const bobbing = a.phase === 'waiting' ? Math.round(Math.sin(time / 380)) : 0;
    const dip = a.phase === 'bite' ? 1 + Math.round(Math.abs(Math.sin(time / 60)) * 2) : a.phase === 'reeling' ? 1 : 0;
    const bx = bob.x + (a.phase === 'reeling' ? Math.round(Math.sin(time / 90) * 2) : 0);
    const by = bob.y + bobbing + dip;
    this.bobber
      .setPosition(Math.round(bx), Math.round(by))
      .setFrame(dip > 0 ? 1 : 0)
      .setDepth(flying ? playerDepth + 1 : this.depths.objects + target.y - 10)
      .setVisible(castT > 0.45);

    // the line: a sagging curve while waiting, taut while a fish pulls
    if (castT > 0.45) {
      const sag = a.phase === 'waiting' ? 7 : a.phase === 'bite' ? 3 : flying ? 2 : 0;
      this.g.lineStyle(1, LINE, 0.85);
      this.g.beginPath();
      this.g.moveTo(tipAt.x, tipAt.y);
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        this.g.lineTo(lerp(tipAt.x, bx, t), lerp(tipAt.y, by - 2, t) + Math.sin(t * Math.PI) * sag);
      }
      this.g.strokePath();
    }

    // the fish under the bobber while it bites and fights; splashes now and then
    const fighting = a.phase === 'bite' || a.phase === 'reeling';
    this.shadow
      .setVisible(fighting)
      .setPosition(Math.round(bx + Math.sin(time / 150) * 4), Math.round(by + 3))
      .setFlipX(Math.cos(time / 150) < 0)
      .setDepth(this.depths.objects + target.y - 11);
    if (fighting && time - this.lastSplash > (a.phase === 'bite' ? 260 : 650)) {
      this.lastSplash = time;
      this.splash(bx, by);
    }
    this.syncAlert(time, a, feet);
    return true;
  }

  private syncAlert(time: number, a: FishingAction, feet: { x: number; y: number }): void {
    const show = a.phase === 'bite';
    this.alert.setVisible(show);
    if (!show) return;
    const t = time - this.alertStart;
    const pop = t < 120 ? Math.round((1 - t / 120) * -4) : 0;
    this.alert.setPosition(Math.round(feet.x), Math.round(feet.y - 32 + pop)).setDepth(this.depths.overlay);
  }

  destroy(): void {
    this.g.destroy();
    this.bobber.destroy();
    this.shadow.destroy();
    this.alert.destroy();
    this.splashes.forEach((s) => s.destroy());
    this.splashes = [];
  }
}

function rotate(v: { x: number; y: number }, angle: number): { x: number; y: number } {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}
