import type Phaser from 'phaser';
import { questMarker, requestMarker, type NpcActor, type Simulation } from '../sim';
import { textureKey, type CharacterSheet } from './assets';
import { chooseAnim, firstFrameOf } from './characters';
import { DEPTH } from './config';

interface NpcView {
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Ellipse;
  mark: Phaser.GameObjects.Image;
  sheet: string;
  /** Last horizontal facing, for sheets with side-view walk rows only (the goat). */
  side: 'left' | 'right';
}

/**
 * The people (and animals) of the world on the shown map: idle and walk animations from their sheets, a
 * shadow, the lost child crying where he waits, and "!" or "?" over the head of someone with a quest.
 */
export class NpcsView {
  private views = new Map<string, NpcView>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
    private mapId: string,
  ) {}

  destroy(): void {
    for (const v of this.views.values()) this.destroyView(v);
    this.views.clear();
  }

  /** Called every frame. */
  sync(time: number): void {
    const seen = new Set<string>();
    for (const a of Object.values(this.sim.state.npcs.actors)) {
      if (a.mapId !== this.mapId) continue;
      const def = this.sim.content.npcs.get(a.id);
      if (!def) continue;
      const sheet = this.scene.registry.get(`sheet:${def.sprite}`) as CharacterSheet | undefined;
      if (!sheet || !this.scene.textures.exists(textureKey.character(def.sprite))) continue;
      seen.add(a.id);
      let v = this.views.get(a.id);
      if (!v) {
        v = {
          sprite: this.scene.add.sprite(a.x, a.y, textureKey.character(def.sprite)).setOrigin(0.5, 1),
          shadow: this.scene.add.ellipse(a.x, a.y, 12, 4, 0x20150d, 0.28).setDepth(DEPTH.shadows),
          mark: this.scene.add.image(0, 0, textureKey.ui('quest-mark'), 0).setOrigin(0.5, 1).setVisible(false),
          sheet: def.sprite,
          side: 'right',
        };
        this.views.set(a.id, v);
      }
      this.pose(v, a, sheet);
      v.sprite.setPosition(Math.round(a.x), Math.round(a.y)).setDepth(DEPTH.objects + a.y);
      v.shadow.setPosition(Math.round(a.x), Math.round(a.y) - 1);
      this.syncMark(v, a, time);
    }
    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      this.destroyView(v);
      this.views.delete(id);
    }
  }

  private pose(v: NpcView, a: NpcActor, sheet: CharacterSheet): void {
    const s = v.sprite;
    if (a.facing === 'left' || a.facing === 'right') v.side = a.facing;
    // the one to find waits where they are (the lost child cries)
    const waiting = !!this.sim.state.npcs.summoned[a.id] && !a.follow;
    if (waiting && sheet.rows.includes('cry') && !a.moving) {
      const key = `${v.sheet}.cry`;
      s.setFlipX(false);
      if (s.anims.currentAnim?.key !== key || !s.anims.isPlaying) s.play(key, true);
      return;
    }
    if (a.moving) {
      const choice = chooseAnim(v.sheet, sheet, 'walk', a.facing) ?? chooseAnim(v.sheet, sheet, 'walk', v.side);
      if (!choice) return;
      s.setFlipX(choice.flipX);
      if (s.anims.currentAnim?.key !== choice.key || !s.anims.isPlaying) s.play(choice.key, true);
      return;
    }
    // standing: the idle row for the facing, else the first walk frame
    s.anims.stop();
    const idle = chooseAnim(v.sheet, sheet, 'idle', a.facing);
    if (idle) {
      s.setFlipX(idle.flipX).setFrame(firstFrameOf(this.scene, v.sheet, sheet, idle.key.slice(v.sheet.length + 1)));
      return;
    }
    const side = chooseAnim(v.sheet, sheet, 'walk', v.side);
    if (side) s.setFlipX(side.flipX).setFrame(firstFrameOf(this.scene, v.sheet, sheet, side.key.slice(v.sheet.length + 1)));
  }

  private syncMark(v: NpcView, a: NpcActor, time: number): void {
    // a quest first, else this week's request
    const mark = questMarker(this.sim, a.id) ?? requestMarker(this.sim, a.id);
    v.mark.setVisible(!!mark);
    if (!mark) return;
    const key = mark === 'offer' ? textureKey.ui('quest-mark') : textureKey.ui('quest-turnin');
    if (v.mark.texture.key !== key) v.mark.setTexture(key, mark === 'offer' ? 0 : undefined);
    if (mark === 'offer') v.mark.setFrame(Math.floor(time / 400) % 2);
    const top = a.y - 30;
    v.mark.setPosition(Math.round(a.x), Math.round(top - 2 + Math.sin(time / 250) * 1.5)).setDepth(DEPTH.objects + a.y + 1);
  }

  private destroyView(v: NpcView): void {
    v.sprite.destroy();
    v.shadow.destroy();
    v.mark.destroy();
  }
}
