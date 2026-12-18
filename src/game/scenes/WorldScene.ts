import Phaser from 'phaser';
import type { Content } from '../../content';
import { frontTile, targetTile, type GameMap, type Simulation, type TilePos, type Vec2 } from '../../sim';
import { textureKey, type CharacterSheet } from '../assets';
import { chooseAnim, firstFrameOf } from '../characters';
import { DEPTH, GAME_HEIGHT, GAME_WIDTH, REG, TILE } from '../config';
import { nightFactor } from '../dayNight';
import { followZoom } from '../scaling';

interface LightSprite {
  image: Phaser.GameObjects.Image;
}

/** Renders the current map and the player from simulation state; turns input into commands. */
export class WorldScene extends Phaser.Scene {
  private sim!: Simulation;
  private content!: Content;
  private sheet!: CharacterSheet;
  private map!: GameMap;
  private player!: Phaser.GameObjects.Sprite;
  private playerShadow!: Phaser.GameObjects.Ellipse;
  private target!: Phaser.GameObjects.Graphics;
  private night!: Phaser.GameObjects.Rectangle;
  private nightLights: LightSprite[] = [];
  private debug!: Phaser.GameObjects.Graphics;
  private keys!: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd' | 'space', Phaser.Input.Keyboard.Key>;
  private lastDir: Vec2 = { x: 0, y: 0 };
  private mouseTile: TilePos | null = null;
  private renderedMapId = '';

  constructor() {
    super('World');
  }

  create(): void {
    this.sim = this.registry.get(REG.sim) as Simulation;
    this.content = this.registry.get(REG.content) as Content;
    this.sheet = this.registry.get('sheet:farmer') as CharacterSheet;
    followZoom(this);

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = {
      up: kb.addKey(K.UP),
      down: kb.addKey(K.DOWN),
      left: kb.addKey(K.LEFT),
      right: kb.addKey(K.RIGHT),
      w: kb.addKey(K.W),
      a: kb.addKey(K.A),
      s: kb.addKey(K.S),
      d: kb.addKey(K.D),
      space: kb.addKey(K.SPACE),
    };
    this.keys.space.on('down', () => this.interact(this.frontTile()));
    this.input.mouse?.disableContextMenu();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.trackPointer(p));
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.trackPointer(p);
      if (p.rightButtonDown()) this.interact(this.currentTarget());
    });
    this.input.on('gameout', () => (this.mouseTile = null));

    this.buildMap();
    const offDay = this.sim.events.on('dayStarted', () => this.syncPlayer(0));
    this.events.once('shutdown', offDay);
  }

  /** (Re)builds every display object for the player's current map. */
  private buildMap(): void {
    this.children.removeAll(true);
    this.nightLights = [];
    const p = this.sim.state.player;
    this.map = this.sim.maps.get(p.mapId);
    this.renderedMapId = p.mapId;

    const tm = this.make.tilemap({ key: this.map.id });
    const tilesets = tm.tilesets.map((ts) => tm.addTilesetImage(ts.name, textureKey.tileset(ts.name))).filter((t): t is Phaser.Tilemaps.Tileset => !!t);
    tm.createLayer('ground', tilesets, 0, 0)?.setDepth(DEPTH.ground);

    for (const obj of this.map.objects) {
      const def = this.content.objects.get(obj.type);
      if (!def) continue;
      if (def.shadow) this.add.ellipse(obj.x, obj.y - 1, def.shadow[0], def.shadow[1], 0x20150d, 0.28).setDepth(DEPTH.shadows);
      const key = textureKey.sprite(def.sprite);
      if (this.textures.exists(key)) {
        this.add.image(obj.x, obj.y, key).setOrigin(0.5, 1).setDepth(DEPTH.objects + obj.y);
      } else {
        // Missing art: clearly marked placeholder of the documented size.
        this.add
          .rectangle(obj.x, obj.y, def.size[0], def.size[1], 0xff00ff, 0.35)
          .setOrigin(0.5, 1)
          .setStrokeStyle(1, 0xff00ff)
          .setDepth(DEPTH.objects + obj.y);
      }
      const lightKey = textureKey.spriteLight(def.sprite);
      if (def.light && this.textures.exists(lightKey)) {
        const image = this.add.image(obj.x, obj.y, lightKey).setOrigin(0.5, 1).setDepth(DEPTH.lights).setAlpha(0);
        this.nightLights.push({ image });
      }
    }

    this.target = this.add.graphics().setDepth(DEPTH.target);
    this.playerShadow = this.add.ellipse(0, 0, 12, 4, 0x20150d, 0.3).setDepth(DEPTH.shadows);
    this.player = this.add.sprite(p.x, p.y, textureKey.character('farmer')).setOrigin(0.5, 1);
    const nightColor = Phaser.Display.Color.HexStringToColor(this.content.balance.dayNight.nightColor).color;
    this.night = this.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, nightColor, 0).setOrigin(0).setDepth(DEPTH.night);
    this.debug = this.add.graphics().setDepth(DEPTH.debug);
    this.syncPlayer(0);
  }

  private trackPointer(p: Phaser.Input.Pointer): void {
    const world = this.cameras.main.getWorldPoint(p.x, p.y);
    this.mouseTile = { x: Math.floor(world.x / TILE), y: Math.floor(world.y / TILE) };
  }

  private frontTile(): TilePos {
    const p = this.sim.state.player;
    return frontTile(p, p.facing, this.map.tileSize);
  }

  private currentTarget(): TilePos {
    const p = this.sim.state.player;
    return targetTile(p, p.facing, this.map.tileSize, this.mouseTile);
  }

  private interact(tile: TilePos): void {
    if (this.sim.paused) return;
    this.sim.dispatch({ type: 'interact', tile });
  }

  private readDirection(): Vec2 {
    const k = this.keys;
    const x = (k.right.isDown || k.d.isDown ? 1 : 0) - (k.left.isDown || k.a.isDown ? 1 : 0);
    const y = (k.down.isDown || k.s.isDown ? 1 : 0) - (k.up.isDown || k.w.isDown ? 1 : 0);
    return { x, y };
  }

  override update(_time: number, delta: number): void {
    const dir = this.readDirection();
    if (dir.x !== this.lastDir.x || dir.y !== this.lastDir.y) {
      this.sim.dispatch({ type: 'move', dir });
      this.lastDir = dir;
    }
    this.sim.update(delta);
    if (this.sim.state.player.mapId !== this.renderedMapId) this.buildMap();
    this.syncPlayer(delta);
    this.drawTarget();
    this.drawNight();
    this.drawDebug();
  }

  private syncPlayer(_delta: number): void {
    const p = this.sim.state.player;
    this.player.setPosition(Math.round(p.x), Math.round(p.y)).setDepth(DEPTH.objects + p.y);
    this.playerShadow.setPosition(Math.round(p.x), Math.round(p.y) - 1);
    const walking = p.moving && !this.sim.paused;
    const anim = chooseAnim('farmer', this.sheet, 'walk', p.facing);
    if (!anim) return;
    this.player.setFlipX(anim.flipX);
    if (walking) {
      if (this.player.anims.currentAnim?.key !== anim.key || !this.player.anims.isPlaying) this.player.play(anim.key, true);
    } else {
      this.player.anims.stop();
      const row = anim.key.slice('farmer.'.length);
      this.player.setFrame(firstFrameOf(this, 'farmer', this.sheet, row));
    }
  }

  private drawTarget(): void {
    const t = this.currentTarget();
    this.target.clear();
    if (this.sim.paused) return;
    this.target.lineStyle(1, 0xfaf8f0, 0.85).strokeRect(t.x * TILE + 0.5, t.y * TILE + 0.5, TILE - 1, TILE - 1);
    this.target.fillStyle(0xfaf8f0, 0.12).fillRect(t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2);
  }

  private drawNight(): void {
    const cfg = this.content.balance.dayNight;
    const f = nightFactor(this.sim.state.time.minute, cfg);
    this.night.setFillStyle(this.night.fillColor, f * cfg.nightMaxAlpha);
    for (const l of this.nightLights) l.image.setAlpha(f);
  }

  private drawDebug(): void {
    const g = this.debug;
    g.clear();
    const m = this.map;
    if (this.registry.get(REG.showGrid)) {
      g.lineStyle(1, 0xfaf8f0, 0.18);
      for (let x = 0; x <= m.width; x++) g.lineBetween(x * TILE, 0, x * TILE, m.height * TILE);
      for (let y = 0; y <= m.height; y++) g.lineBetween(0, y * TILE, m.width * TILE, y * TILE);
    }
    if (this.registry.get(REG.showCollision)) {
      g.fillStyle(0xd36a43, 0.35);
      for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) if (m.blocked[y * m.width + x]) g.fillRect(x * TILE, y * TILE, TILE, TILE);
      g.fillStyle(0x5a9aa8, 0.3);
      for (const z of m.zones) if (z.width > 0) g.fillRect(z.x, z.y, z.width, z.height);
      const p = this.sim.state.player;
      const c = this.content.balance.player.collider;
      g.lineStyle(1, 0xfff1bf, 1).strokeRect(p.x - c.w / 2, p.y - c.h, c.w, c.h);
    }
  }
}
