import type Phaser from 'phaser';
import { animalsOf, productOf, spriteOf, type Animal, type Simulation } from '../sim';
import { textureKey, type CharacterSheet } from './assets';
import { chooseAnim, firstFrameOf } from './characters';
import { DEPTH } from './config';

interface AnimalView {
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Ellipse;
  bubble: Phaser.GameObjects.Container | null;
  /** Sheet the sprite uses now (changes when a sheep is shorn). */
  sheet: string;
  /** Last horizontal facing, for walking up or down with side-view rows. */
  side: 'left' | 'right';
}

const HEART = 'fx:heart';
const BUBBLE = 'fx:animal-bubble';

/**
 * Draws the animals of the shown map from simulation state: walk, idle and eat animations from their
 * character sheets, a shadow, a bubble with the product when one is ready, and hearts when petted.
 */
export class AnimalsView {
  private views = new Map<number, AnimalView>();
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sim: Simulation,
    private mapId: string,
  ) {
    if (!scene.textures.exists(HEART)) {
      // 7x6 pixel heart
      const g = scene.make.graphics({}, false);
      g.fillStyle(0xd2453a, 1);
      for (const [x, y, w] of [[1, 0, 2], [4, 0, 2], [0, 1, 7], [0, 2, 7], [1, 3, 5], [2, 4, 3], [3, 5, 1]] as const) g.fillRect(x, y, w, 1);
      g.fillStyle(0xf2a39a, 1).fillRect(1, 1, 1, 1);
      g.generateTexture(HEART, 7, 6);
      g.destroy();
    }
    if (!scene.textures.exists(BUBBLE)) {
      // 16x18 speech bubble: paper box with a dark outline and a tail at the bottom
      const g = scene.make.graphics({}, false);
      g.fillStyle(0x20150d, 1).fillRect(1, 0, 14, 1).fillRect(1, 14, 14, 1).fillRect(0, 1, 1, 13).fillRect(15, 1, 1, 13);
      g.fillStyle(0xfaf8f0, 1).fillRect(1, 1, 14, 13);
      g.fillStyle(0xe8d8b8, 1).fillRect(1, 12, 14, 2);
      g.fillStyle(0xfaf8f0, 1).fillRect(6, 14, 4, 1).fillRect(7, 15, 2, 1);
      g.fillStyle(0x20150d, 1).fillRect(5, 14, 1, 1).fillRect(10, 14, 1, 1).fillRect(6, 15, 1, 1).fillRect(9, 15, 1, 1).fillRect(7, 16, 2, 1);
      g.generateTexture(BUBBLE, 16, 17);
      g.destroy();
    }
    this.offs.push(
      sim.events.on('animalPetted', (e) => {
        if (e.mapId !== this.mapId) return;
        const v = this.views.get(e.animalId);
        if (v) this.hearts(v.sprite.x, v.sprite.y - v.sprite.height + 2);
      }),
    );
  }

  /** The map shown changed: drop every view. */
  setMap(mapId: string): void {
    this.mapId = mapId;
    this.clear();
  }

  clear(): void {
    for (const v of this.views.values()) this.destroyView(v);
    this.views.clear();
  }

  destroy(): void {
    this.clear();
    this.offs.forEach((off) => off());
  }

  /** Called every frame. */
  sync(time: number): void {
    const seen = new Set<number>();
    for (const a of animalsOf(this.sim, this.mapId)) {
      if (a.inside) continue;
      const def = this.sim.content.animals.get(a.type);
      if (!def) continue;
      const sheetName = spriteOf(def, a);
      const sheet = this.scene.registry.get(`sheet:${sheetName}`) as CharacterSheet | undefined;
      if (!sheet || !this.scene.textures.exists(textureKey.character(sheetName))) continue;
      seen.add(a.id);
      let v = this.views.get(a.id);
      if (!v || v.sheet !== sheetName) {
        if (v) this.destroyView(v);
        v = {
          sprite: this.scene.add.sprite(a.x, a.y, textureKey.character(sheetName)).setOrigin(0.5, 1),
          shadow: this.scene.add.ellipse(a.x, a.y, Math.max(8, def.collider.w + 2), 4, 0x20150d, 0.28).setDepth(DEPTH.shadows),
          bubble: null,
          sheet: sheetName,
          side: a.facing === 'left' ? 'left' : 'right',
        };
        this.views.set(a.id, v);
      }
      this.pose(v, a, sheet);
      v.sprite.setPosition(Math.round(a.x), Math.round(a.y)).setDepth(DEPTH.objects + a.y);
      v.shadow.setPosition(Math.round(a.x), Math.round(a.y) - 1);
      this.syncBubble(v, a, productOf(def, a), time);
    }
    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      this.destroyView(v);
      this.views.delete(id);
    }
  }

  private pose(v: AnimalView, a: Animal, sheet: CharacterSheet): void {
    if (a.facing === 'left' || a.facing === 'right') v.side = a.facing;
    const s = v.sprite;
    // Side-view rows (walk, eat) follow the last horizontal direction; idle uses its down/up rows.
    const action = a.act === 'walk' ? 'walk' : a.act === 'eat' ? 'eat' : 'idle';
    const facing = action === 'idle' ? (a.facing === 'up' ? 'up' : a.facing === 'down' ? 'down' : v.side) : v.side;
    const choice = chooseAnim(v.sheet, sheet, action, facing) ?? chooseAnim(v.sheet, sheet, 'walk', v.side);
    if (!choice) return;
    s.setFlipX(choice.flipX);
    if (action === 'idle' && (facing === 'left' || facing === 'right')) {
      // standing sideways: the first walk frame, still
      s.anims.stop();
      s.setFrame(firstFrameOf(this.scene, v.sheet, sheet, 'walk-right'));
      return;
    }
    if (s.anims.currentAnim?.key !== choice.key || !s.anims.isPlaying) s.play(choice.key, true);
  }

  private syncBubble(v: AnimalView, a: Animal, product: string, time: number): void {
    if (!a.ready) {
      v.bubble?.destroy();
      v.bubble = null;
      return;
    }
    if (!v.bubble) {
      const box = this.scene.add.image(0, 0, BUBBLE).setOrigin(0.5, 1);
      const icon = this.scene.add.image(0, -10, textureKey.item(product)).setScale(0.75);
      v.bubble = this.scene.add.container(0, 0, [box, icon]);
    }
    const bob = Math.round(Math.sin(time / 300) * 1.5);
    v.bubble.setPosition(Math.round(a.x), Math.round(a.y - v.sprite.height + 4 + bob)).setDepth(DEPTH.objects + a.y + 1);
  }

  private hearts(x: number, y: number): void {
    for (let i = 0; i < 2; i++) {
      const h = this.scene.add
        .image(x + (i ? 4 : -4), y, HEART)
        .setDepth(DEPTH.rain - 1)
        .setAlpha(0.95);
      this.scene.tweens.add({ targets: h, y: y - 14 - i * 3, alpha: 0, duration: 900, delay: i * 120, ease: 'Sine.easeOut', onComplete: () => h.destroy() });
    }
  }

  private destroyView(v: AnimalView): void {
    v.sprite.destroy();
    v.shadow.destroy();
    v.bubble?.destroy();
  }
}
