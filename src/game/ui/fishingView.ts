import type Phaser from 'phaser';
import type { Simulation } from '../../sim';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import type { UiKit } from './slotGrid';

/** Inside of the meter image (ui/fish-meter.png): the water channel the fish swims in. */
const CHANNEL = { x: 6, y: 7, w: 11, h: 98 };
const METER = { w: 24, h: 112 };
/** Inside of ui/progress-fill.png. */
const FILL = { y: 2, h: 108 };

/**
 * The reeling mini-game beside the farmer: the meter with the fish, the green bar the player lifts and the
 * catch progress. It only draws the simulation's state (sim/systems/fishing).
 */
export class FishingView {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private zone!: Phaser.GameObjects.NineSlice;
  private fish!: Phaser.GameObjects.Image;
  private fill!: Phaser.GameObjects.Image;
  private shown = false;

  constructor(
    kit: UiKit,
    private readonly sim: Simulation,
    /** Where the farmer and the bobber are on screen (UI coordinates). */
    private readonly screenPos: (x: number, y: number) => { x: number; y: number },
  ) {
    this.scene = kit.scene;
    this.build();
  }

  get isShown(): boolean {
    return this.shown;
  }

  private build(): void {
    const s = this.scene;
    const meter = s.add.image(0, 0, textureKey.ui('fish-meter')).setOrigin(0, 0);
    this.zone = s.add.nineslice(CHANNEL.x + CHANNEL.w / 2, 0, textureKey.ui('fish-zone'), undefined, CHANNEL.w + 1, 24, 3, 3, 3, 3).setOrigin(0.5, 0);
    this.fish = s.add.image(CHANNEL.x + CHANNEL.w / 2, 0, textureKey.ui('fish-icon'));
    const frame = s.add.image(METER.w + 2, 0, textureKey.ui('progress-frame')).setOrigin(0, 0);
    this.fill = s.add.image(METER.w + 2, 0, textureKey.ui('progress-fill')).setOrigin(0, 0);
    this.container = s.add.container(0, 0, [meter, this.zone, this.fish, frame, this.fill]).setDepth(55).setVisible(false);
  }

  /** Called every frame. */
  update(time: number): void {
    const a = this.sim.state.fishing.action;
    const r = a?.phase === 'reeling' ? a.reel : null;
    if (!a || !r) {
      if (this.shown) this.container.setVisible(false);
      this.shown = false;
      return;
    }
    this.shown = true;
    // beside the farmer, on the side away from the bobber
    const p = this.sim.state.player;
    const me = this.screenPos(p.x, p.y);
    const bob = this.screenPos(a.tile.x * 16 + 8, a.tile.y * 16 + 8);
    const left = bob.x > me.x + 4;
    const w = METER.w + 12;
    let x = left ? me.x - 22 - w : me.x + 22;
    x = Math.max(4, Math.min(GAME_WIDTH - w - 4, x));
    let y = Math.round(me.y - 24 - METER.h / 2);
    y = Math.max(4, Math.min(GAME_HEIGHT - METER.h - 30, y));
    const inside = r.fish >= r.bar && r.fish <= r.bar + r.barSize;
    // the meter trembles while the fish is out of the bar
    const shake = inside ? 0 : Math.round(Math.sin(time / 28));
    this.container.setPosition(Math.round(x) + shake, y).setVisible(true);
    const barH = Math.max(6, Math.round(CHANNEL.h * r.barSize));
    const barTop = CHANNEL.y + Math.round(CHANNEL.h * (1 - r.bar - r.barSize));
    this.zone.setSize(CHANNEL.w + 1, barH).setY(barTop).setAlpha(inside ? 1 : 0.7);
    const fy = CHANNEL.y + Math.round(CHANNEL.h * (1 - r.fish));
    this.fish.setY(Math.max(CHANNEL.y + 4, Math.min(CHANNEL.y + CHANNEL.h - 4, fy))).setFlipX(r.fishVel < 0);
    const fillH = Math.round(FILL.h * r.progress);
    this.fill.setCrop(0, FILL.y + FILL.h - fillH, 8, fillH);
    // the fill turns from red to green as the catch nears
    const t = r.progress;
    this.fill.setTint(t > 0.66 ? 0xffffff : t > 0.33 ? 0xf0d060 : 0xe07050);
  }
}
