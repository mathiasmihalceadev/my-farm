import Phaser from 'phaser';
import { isEdible, moodOf, type Content } from '../../content';
import {
  anchorForTile,
  castTarget,
  connectionMask,
  cropStage,
  frontTile,
  fruitPlantOf,
  gateOf,
  isGateVertical,
  isPlaceable,
  isSwinging,
  isWater,
  isWet,
  objectAt,
  objectTile,
  pathsOf,
  rodOf,
  placementFootprint,
  placementProblem,
  plantingProblem,
  playerTile,
  soilOf,
  targetTile,
  treeForSeed,
  type GameMap,
  type Simulation,
  type TilePos,
  type Vec2,
  type Facing,
  CHUNK,
  type MapSource,
  type WorldObject,
  isFighting,
  heldWeapon,
  objectsOf,
  spotOf,
  areaAt,
} from '../../sim';
import { effectsVolume, playSfx, setLoopVolume, type AudioDirector } from '../audio';
import { textureKey, type CharacterSheet } from '../assets';
import { chooseAnim, chooseWalk, firstFrameOf } from '../characters';
import { DEPTH, GAME_HEIGHT, GAME_WIDTH, REG, TILE } from '../config';
import { nightFactor } from '../dayNight';
import { carriedLight } from '../../sim';
import { cameraBounds, followZoom } from '../scaling';
import { AnimalsView } from '../animalsView';
import { NpcsView } from '../npcsView';
import { WildView } from '../wildView';
import { EnemiesView } from '../enemiesView';
import { DrawFx } from '../drawFx';
import { HeartView } from '../heartView';
import { DeepCaveView } from '../deepCaveView';
import { WaterRipples } from '../waterFx';
import { FishingFx } from '../fishingFx';
import { ChunkedTileLayer, chunkKey, type MapTileset } from '../chunkedLayer';
import type { UIScene } from './UIScene';
import { getTouch } from '../touch';

interface ObjectView {
  type: string;
  image: Phaser.GameObjects.Image;
  shadow?: Phaser.GameObjects.Ellipse | Phaser.GameObjects.Image;
  light?: Phaser.GameObjects.Image;
  /** How much of its glow shows (it eases out while the farmer stands in front of it). */
  lightShown?: number;
  /** The flat part under it (`ground` in objects.json). */
  ground?: Phaser.GameObjects.Image;
  /** Fruit drawn over a fruit plant. */
  overlay?: Phaser.GameObjects.Image;
  /** Fence rails reaching into a neighbouring building, behind its wall, so the fence meets it with no gap. */
  stubs?: Phaser.GameObjects.Image[];
  /** How opaque it is now: tall things the farmer walks behind ease to see-through and back. */
  fade?: number;
  /** How opaque it is heading for (worked out again only when the farmer moves). */
  fadeTarget?: number;
}

/** How see-through a tree, bush or building gets while the farmer is behind it. */
const OCCLUDER_ALPHA = 0.42;
/** Only things at least this tall (px) hide the farmer enough to fade; fences and crops stay as they are. */
const OCCLUDER_MIN_HEIGHT = 28;
/** Points of the farmer's body (from his feet) checked against the picture in front of him. */
const BODY_POINTS: readonly (readonly [number, number])[] = [
  [0, -24],
  [0, -14],
  [-4, -18],
  [4, -18],
  [0, -6],
];

/** Shade of an underground map (the cave), and the farmer's light there. */
const CAVE_SHADE = 0.5;
const GLOW = 'fx:player-glow';

/** How long a fresh catch is held up over the farmer's head. */
const CATCH_SHOW_MS = 1300;

/** Fence sheet frame with rails both ways (east + west), used for the stubs into buildings. */
const FENCE_RAIL_EW = 2 | 8;
/** How far a stub reaches into the building's tile (px). */
const STUB_REACH = 12;

/** How an object looks right now: sheet frame and fruit overlay. */
interface ObjectLook {
  frame: number | null;
  overlay: string | null;
}

interface GroundView {
  image: Phaser.GameObjects.Image;
  shadow: Phaser.GameObjects.Ellipse;
  born: number;
}

interface Swing {
  start: number;
  tool: string;
  /** The farmer sheet has a row for this tool; otherwise a placeholder swing is drawn. */
  animated: boolean;
}

const FX_PIXEL = 'fx:px';
/** Touch play: a press aims the way the farmer faces when neither stick nor drag says otherwise. */
const FACING_VEC: Record<Facing, Vec2> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
/** Touch play: how far out along the aim the draw ring shows (px). */
const TOUCH_RING_DISTANCE = 96;

/** A stick's deflection as a walking direction: one of 16 ways at full pace (few commands, smooth turns). */
export function stickDirection(stick: { x: number; y: number }): Vec2 {
  const step = Math.PI / 8;
  const a = Math.round(Math.atan2(stick.y, stick.x) / step) * step;
  const r = (v: number) => (Math.abs(v) < 1e-6 ? 0 : Math.round(v * 1000) / 1000);
  return { x: r(Math.cos(a)), y: r(Math.sin(a)) };
}
/** Tint of wet soil when the tileset has no `soil-wet-<mask>` tile. */
const WET_TINT = 0x8a7468;
const RAIN_SOUND = 'sfx_rain';
/** The camera centres on the farmer's body, this many px above the feet. */
const PLAYER_CENTER_OFFSET = 12;
const RAIN_VOLUME = 0.3;

interface CropView {
  key: string;
  image: Phaser.GameObjects.Image;
}

/** Chunks around the camera that are built (ground layer, object sprites); a wider ring is kept before dropping. */
const CHUNK_MARGIN = 1;
/** How long each water animation frame shows (ms): slow, like a calm pond. */
const WATER_FRAME_MS = 450;
const CHUNK_KEEP = 2;

/** Renders the current map, its objects and the player from simulation state; turns input into commands. */
export class WorldScene extends Phaser.Scene {
  private sim!: Simulation;
  private content!: Content;
  private sheet!: CharacterSheet;
  private map!: GameMap;
  private player!: Phaser.GameObjects.Sprite;
  private playerShadow!: Phaser.GameObjects.Ellipse;
  private toolIcon!: Phaser.GameObjects.Image;
  private target!: Phaser.GameObjects.Graphics;
  private night!: Phaser.GameObjects.Rectangle;
  private debug!: Phaser.GameObjects.Graphics;
  private keys!: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd' | 'space' | 'shift', Phaser.Input.Keyboard.Key>;
  private lastDir: Vec2 = { x: 0, y: 0 };
  private lastRun = false;
  private unbindTouch: (() => void) | undefined;
  /** Last diagonal heading while walking (null: walking straight), for the diagonal walk rows. */
  private heading: { x: number; y: number } | null = null;
  private mouseTile: TilePos | null = null;
  private renderedMapId = '';
  private renderedRev = -1;
  private objectViews = new Map<number, ObjectView>();
  /** The farmer's spot and the sprites' state when the see-through fade was last worked out. */
  private fadeKey = '';
  private groundViews = new Map<number, GroundView>();
  private swing: Swing | null = null;
  private holdingUse = false;
  /** The on-screen action button is held (touch play). */
  private touchUse = false;
  /** Where a touch press aims (from the farmer's chest): the thumb's drag, else the stick, else the facing. */
  private touchAim: Vec2 | null = null;
  private popups = 0;
  /** Global tile ID by tile type name (`soil-tilled-5`) for the current map's tilesets. */
  private tileGids = new Map<string, number>();
  private soilLayer: ChunkedTileLayer | null = null;
  private groundLayer: ChunkedTileLayer | null = null;
  /** Objects of the shown map by chunk (rebuilt when the world changes) and the chunks drawn now. */
  private objectChunks = new Map<string, WorldObject[]>();
  private shownChunks = new Set<string>();
  private chunkRange = '';
  private objectsDirty = true;
  private waterFrame = -1;
  private ripples?: WaterRipples;
  private soilTiles = new Set<string>();
  private cropViews = new Map<string, CropView>();
  private renderedFarmRev = -1;
  private rain!: Phaser.GameObjects.Particles.ParticleEmitter;
  private rainTint!: Phaser.GameObjects.Rectangle;
  private animals: AnimalsView | null = null;
  private npcs: NpcsView | null = null;
  private wild: WildView | null = null;
  private enemies: EnemiesView | null = null;
  /** v0.4 combat tuning: the draw meter, the aim ring, arrows stuck in trees. */
  private drawFx: DrawFx | null = null;
  /** v0.4 stage 6: the iele, roots, wisps, the old forest's shade and the ending. */
  private heart: HeartView | null = null;
  /** v0.4 stage 5: the pitch dark of the deep cave, falling rocks, cracks. */
  private deepCave: DeepCaveView | null = null;
  /** The farmer was hit: he flashes red until then. */
  private hurtUntil = 0;
  /** Extra shade by day of the map shown (its mood). */
  private shade = 0;
  /** The part of the map with its own music the farmer is in (the village), checked every half second. */
  private areaKey = '';
  private areaCheckAt = 0;
  /** Area the camera may show (the map, or a screen centred on a small map). */
  private view = { x: 0, y: 0, width: GAME_WIDTH, height: GAME_HEIGHT };
  private rainSound: Phaser.Sound.BaseSound | null = null;
  private renderedWeather = '';
  private floorLayer: ChunkedTileLayer | null = null;
  /** Placed paths drawn as images (when the tileset has no tile for them), by `x,y`. */
  private floorImages = new Map<string, Phaser.GameObjects.Image>();
  private floorTiles = new Set<string>();
  private renderedFloorRev = -1;
  private ghost!: Phaser.GameObjects.Image;
  private fishingFx: FishingFx | null = null;
  private playerGlow: Phaser.GameObjects.Image | null = null;
  /** The reel button state last sent to the simulation (mini-game). */
  private lastReel = false;
  /** A fresh catch held up over the farmer's head. */
  private caught: { until: number; icon: Phaser.GameObjects.Image } | null = null;
  /** Objects whose frames play in a loop (lit fires), with their frame count and speed. */
  private animated = new Map<ObjectView, { frames: number; fps: number }>();

  constructor() {
    super('World');
  }

  create(): void {
    this.sim = this.registry.get(REG.sim) as Simulation;
    this.content = this.registry.get(REG.content) as Content;
    this.sheet = this.registry.get('sheet:farmer') as CharacterSheet;
    // The scene object is reused for the next game: forget the previous one.
    this.lastDir = { x: 0, y: 0 };
    this.swing = null;
    this.holdingUse = false;
    this.mouseTile = null;
    this.rainSound = null;
    this.lastReel = false;
    this.caught = null;
    followZoom(this, undefined, false);
    if (!this.textures.exists(FX_PIXEL)) {
      const g = this.make.graphics({}, false);
      g.fillStyle(0xffffff, 1).fillRect(0, 0, 2, 2);
      g.generateTexture(FX_PIXEL, 2, 2);
      g.destroy();
    }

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
      shift: kb.addKey(K.SHIFT),
    };
    this.keys.space.on('down', () => this.actInFront());
    // C: crouch and sneak (hunting); the simulation ends it when the farmer runs
    kb.addKey(K.C).on('down', () => {
      if (!this.sim.paused) this.sim.dispatch({ type: 'sneak' });
    });
    this.input.mouse?.disableContextMenu();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.trackPointer(p));
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.trackPointer(p);
      if (this.ui()?.pointerOverUi(p)) return;
      // held by a strigoi: every click is a struggle
      if (this.struggle()) return;
      if (p.rightButtonDown()) this.rightClick();
      else if (p.leftButtonDown()) {
        this.holdingUse = true;
        // a rod casts towards the clicked tile, however far (the simulation keeps it within reach)
        // a bow or sling is drawn while the button is held and shoots when it is let go
        if (this.drawSelected()) this.startDraw(p);
        else if (this.weaponSelected()) this.attack(p);
        else if (this.rodSelected()) this.fish(this.mouseTile ?? undefined);
        else this.useItem(this.currentTarget());
      }
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      this.holdingUse = false;
      this.releaseDraw(p);
    });
    this.input.on('pointerupoutside', (p: Phaser.Input.Pointer) => {
      this.holdingUse = false;
      this.releaseDraw(p);
    });
    this.input.on('gameout', () => {
      this.mouseTile = null;
      this.holdingUse = false;
    });
    // a tap on the world leaves no hover behind (the target falls back to the tile in front)
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (p.wasTouch) this.mouseTile = null;
    });
    this.bindTouch();

    this.buildMap();
    const ev = this.sim.events;
    const subs = [
      ev.on('dayStarted', () => {
        this.swing = null;
        this.syncPlayer();
      }),
      ev.on('toolSwung', (e) => this.startSwing(e.tool)),
      ev.on('toolUsed', (e) => {
        const tool = this.content.items.get(e.tool)?.tool;
        // Filling the can at the lake has its own sound.
        if (tool?.action === 'water' && isWater(this.sim.maps.get(e.mapId), e.tile.x, e.tile.y)) return;
        playSfx(this, tool?.sound);
      }),
      ev.on('soilTilled', (e) => this.burst(this.tileCentre(e.tile), 0x8a5a34, 6)),
      ev.on('tileWatered', (e) => this.burst(this.tileCentre(e.tile), 0x76a0c4, 6)),
      ev.on('wateringCanRefilled', (e) => {
        playSfx(this, 'sfx_refill');
        this.burst(this.tileCentre(e.tile), 0x76a0c4, 10);
      }),
      ev.on('cropPlanted', (e) => {
        playSfx(this, 'sfx_plant');
        this.burst(this.tileCentre(e.tile), 0x8a5a34, 4);
      }),
      ev.on('cropHarvested', (e) => {
        playSfx(this, 'sfx_harvest');
        this.burst(this.tileCentre(e.tile), 0x93912e, 8);
      }),
      ev.on('obstacleHit', (e) => this.onHit(e.objectId, e.type, e.tile)),
      ev.on('obstacleResisted', (e) => this.shake(e.objectId)),
      ev.on('obstacleCleared', (e) => this.onCleared(e.type, e.tile, e.leaves !== null)),
      // a fresh catch is held up over the farmer's head instead
      ev.on('itemsGained', (e) => !this.sim.state.fishing.action && this.popup(e.item, `+${e.count}`)),
      ev.on('treePlanted', (e) => {
        playSfx(this, 'sfx_plant');
        this.burst(this.tileCentre(e.tile), 0x8a5a34, 4);
      }),
      ev.on('fruitPicked', (e) => {
        playSfx(this, 'sfx_harvest');
        this.shake(e.objectId);
        this.burst({ x: e.tile.x * TILE + 8, y: e.tile.y * TILE - 6 }, 0x93912e, 8);
      }),
      ev.on('objectPlaced', (e) => {
        playSfx(this, 'sfx_place');
        this.burst(this.tileCentre(e.tile), 0xab7646, 5);
      }),
      ev.on('pathPlaced', (e) => {
        playSfx(this, 'sfx_place');
        this.burst(this.tileCentre(e.tile), 0xbdb6aa, 5);
      }),
      ev.on('objectPickedUp', (e) => {
        playSfx(this, 'sfx_pickup');
        this.burst(this.tileCentre(e.tile), 0xab7646, 8);
      }),
      ev.on('pathRemoved', (e) => {
        playSfx(this, 'sfx_pickup');
        this.burst(this.tileCentre(e.tile), 0xbdb6aa, 8);
      }),
      ev.on('gateToggled', () => playSfx(this, 'sfx_gate')),
      ev.on('chestNotEmpty', (e) => this.shake(e.objectId)),
      ev.on('chestOpened', () => {
        playSfx(this, 'sfx_chest_open');
        this.renderedRev = -1;
      }),
      ev.on('chestClosed', () => {
        playSfx(this, 'sfx_chest_close');
        this.renderedRev = -1;
      }),
      ev.on('itemPickedUp', () => playSfx(this, 'sfx_pickup')),
      ev.on('lineCast', () => playSfx(this, 'sfx_cast')),
      ev.on('bobberLanded', (e) => {
        playSfx(this, 'sfx_plop', 0.8);
        this.fishingFx?.splash(e.tile.x * TILE + 8, e.tile.y * TILE + 10);
      }),
      ev.on('fishBit', () => {
        playSfx(this, 'sfx_bite');
        this.fishingFx?.bite(this.time.now);
      }),
      ev.on('fishHooked', () => playSfx(this, 'sfx_reel', 0.7)),
      ev.on('fishCaught', (e) => {
        playSfx(this, 'sfx_catch');
        this.fishingFx?.splash(e.tile.x * TILE + 8, e.tile.y * TILE + 10);
        this.holdUp(e.item);
      }),
      ev.on('fishEscaped', (e) => {
        if (e.reason !== 'cancelled') playSfx(this, 'sfx_escape', 0.8);
        this.fishingFx?.splash(e.tile.x * TILE + 8, e.tile.y * TILE + 10);
      }),
      ev.on('fireLit', (e) => {
        playSfx(this, 'sfx_fire');
        this.burst(this.tileCentre(e.tile), 0xf0a040, 8);
      }),
      ev.on('dishCooked', () => playSfx(this, 'sfx_cook', 0.8)),
      ev.on('placeBlessed', () => playSfx(this, 'sfx_task', 0.7)),
      ev.on('placeRepaired', () => playSfx(this, 'sfx_place')),
      ev.on('placeOpened', () => playSfx(this, 'sfx_gate')),
      ev.on('letterFound', (e) => !e.quiet && playSfx(this, 'sfx_page', 0.7)),
      ev.on('placeFound', (e) => {
        playSfx(this, e.money > 0 ? 'sfx_coins' : 'sfx_chest_open');
        const it = e.items[0];
        if (it) this.holdUp(it.item);
      }),
      ev.on('mapChanged', () => playSfx(this, 'sfx_steps_grass', 0.5)),
      ev.on('hiveColonized', () => playSfx(this, 'sfx_buzz', 0.6)),
      ev.on('honeyHarvested', (e) => {
        playSfx(this, 'sfx_harvest');
        this.holdUp(e.honey);
      }),
      ev.on('swarmCaught', () => {
        playSfx(this, 'sfx_buzz', 0.7);
        this.holdUp('item.bee-colony');
      }),
      ev.on('wildHiveRobbed', (e) => {
        playSfx(this, 'sfx_buzz', 0.7);
        if (!e.empty) this.cameras.main.shake(120, 0.002);
      }),
      ev.on('surpriseFound', () => playSfx(this, 'sfx_coins')),
      ev.on('wildStartled', (e) => {
        const species = this.content.wildlife.species.get(e.species);
        const sound = e.species === 'wild.owl' ? 'sfx_owl' : e.species === 'wild.frog' ? 'sfx_frog' : species?.curls ? null : 'sfx_rustle';
        if (sound) playSfx(this, sound, 0.45);
      }),
      ev.on('encyclopediaCompleted', () => playSfx(this, 'sfx_task')),
      // fighting
      ev.on('attackStarted', (e) => playSfx(this, this.content.weapons.byItem.get(e.weapon)?.sound, e.combo === 3 ? 0.9 : e.power !== undefined ? 0.35 + e.power * 0.4 : 0.6)),
      ev.on('enemyEvaded', (e) => this.fxOnce('fx/dust', e.x, e.y - 4, 3, 260)),
      ev.on('projectileLanded', (e) => e.mapId === this.map.id && this.drawFx?.landed(e, this.time.now)),
      ev.on('dodgeStarted', () => {
        playSfx(this, 'sfx_roll', 0.5);
        const p = this.sim.state.player;
        this.fxOnce('fx/dust', p.x, p.y - 4, 3, 300);
      }),
      ev.on('enemyHit', (e) => {
        this.enemies?.flash(e.id);
        playSfx(this, 'sfx_hit', 0.7);
        const def = this.content.enemies.byId.get(e.enemy);
        this.fxOnce('fx/hit', e.x, e.y - (def?.flies ? 16 : (def?.radius ?? 8)), 3, 220);
      }),
      // hunting (v0.4)
      ev.on('animalHit', (e) => {
        playSfx(this, 'sfx_hit', 0.6);
        const r = this.content.wildlife.species.get(e.species)?.hunt?.radius ?? 7;
        this.fxOnce('fx/hit', e.x, e.y - r, 3, 220);
      }),
      ev.on('animalHunted', (e) => {
        playSfx(this, 'sfx_enemy_down', 0.5);
        this.fxOnce('fx/dust', e.x, e.y - 2, 3, 420);
      }),
      ev.on('enemyKilled', (e) => {
        playSfx(this, 'sfx_enemy_down', 0.7);
        this.fxOnce('fx/dust', e.x, e.y - 2, 3, 420);
      }),
      ev.on('enemyAlerted', (e) => {
        this.enemies?.alerted(e.id);
        const s = { 'enemy.boar': 'sfx_boar', 'enemy.viper': 'sfx_hiss', 'enemy.old-bear': 'sfx_bear' }[e.enemy];
        if (s) playSfx(this, s, 0.6);
      }),
      ev.on('enemyAttack', (e) => {
        if (e.enemy === 'enemy.boar') playSfx(this, 'sfx_boar', 0.8);
        if (e.enemy === 'enemy.old-bear') {
          playSfx(this, 'sfx_bear', 0.9);
          if (e.kind === 'swipe') this.cameras.main.shake(160, 0.006);
        }
      }),
      // the story (v0.4)
      ev.on('bossStarted', (e) => {
        // the church bell tolls for the Mayor Strigoi, gold dust for Vâlva, roots for Muma Pădurii; the bear roars
        if (e.enemy === 'enemy.strigoi-mayor') playSfx(this, 'sfx_bell', 0.9);
        else if (e.enemy === 'enemy.valva-bailor') playSfx(this, 'sfx_gold_dust', 0.9);
        else if (e.enemy === this.content.heart?.ending.boss) {
          playSfx(this, 'sfx_roots', 0.9);
          this.cameras.main.shake(260, 0.004);
        } else {
          playSfx(this, 'sfx_bear_roar', 0.9);
          this.cameras.main.shake(260, 0.005);
        }
        this.audio()?.setBossMusic(this.content.enemies.byId.get(e.enemy)?.boss?.music ?? null);
      }),
      ev.on('bossEnded', (e) => {
        if (e.beaten) playSfx(this, 'sfx_task', 0.8);
        this.audio()?.setBossMusic(null);
      }),
      // creatures of the night (v0.4 stage 4)
      ev.on('enemyRecoiled', (e) => e.enemy === 'enemy.strigoi' && playSfx(this, 'sfx_strigoi_hiss', 0.5)),
      ev.on('enemyBurned', (e) => this.burst({ x: e.x, y: e.y - 14 }, 0xffe7a0, 4)),
      ev.on('enemyCrumbled', (e) => {
        this.fxOnce('fx/dust', e.x, e.y - 6, 3, 520);
        this.burst({ x: e.x, y: e.y - 10 }, 0xb8b0a0, 12);
        playSfx(this, 'sfx_poof', 0.5);
      }),
      ev.on('playerGrabbed', () => {
        playSfx(this, 'sfx_strigoi_hiss', 0.9);
        this.cameras.main.shake(200, 0.004);
      }),
      ev.on('grabStruggled', () => this.cameras.main.shake(60, 0.002)),
      // a boss fight never follows the farmer to another map or into the next day
      ev.on('mapChanged', () => this.audio()?.setBossMusic(null)),
      ev.on('dayStarted', () => this.audio()?.setBossMusic(null)),
      ev.on('grabReleased', (e) => e.broken && playSfx(this, 'sfx_roll', 0.5)),
      ev.on('bossMisted', (e) => {
        // into the mist, or (v0.4 stage 5) under the water of the lake
        const water = !!this.content.enemies.byId.get(e.enemy)?.boss?.mist?.water;
        playSfx(this, water ? 'sfx_plop' : 'sfx_mist', 0.8);
        this.burst({ x: e.x, y: e.y - 20 }, water ? 0x6a9aa8 : 0xc8ccd8, 16);
      }),
      ev.on('bossAppeared', (e) => this.burst({ x: e.x, y: e.y - 20 }, this.content.enemies.byId.get(e.enemy)?.boss?.mist?.water ? 0x6a9aa8 : 0xc8ccd8, 12)),
      // the deep cave (v0.4 stage 5)
      ev.on('flockWoke', () => playSfx(this, 'sfx_bats', 0.7)),
      ev.on('enemyScattered', (e) => this.burst({ x: e.x, y: e.y - 14 }, 0x5a4a44, 4)),
      ev.on('playerWebbed', () => {
        const p = this.sim.state.player;
        this.burst({ x: p.x, y: p.y - 12 }, 0xe8e8ee, 10);
      }),
      ev.on('webCut', (e) => {
        playSfx(this, 'sfx_scythe', 0.6);
        this.burst({ x: e.x, y: e.y - 12 }, 0xe8e8ee, 12);
      }),
      ev.on('webBurned', (e) => {
        playSfx(this, 'sfx_fire', 0.7);
        this.burst({ x: e.x, y: e.y - 12 }, 0xffb060, 14);
      }),
      ev.on('playerBlinded', () => {
        playSfx(this, 'sfx_gold_dust', 0.8);
        this.cameras.main.flash(260, 255, 214, 120);
      }),
      ev.on('rocksWarned', () => playSfx(this, 'sfx_rock_fall', 0.35)),
      ev.on('rockFell', (e) => {
        this.fxOnce('fx/dust', e.x, e.y - 2, 3, 380);
        this.burst({ x: e.x, y: e.y - 4 }, 0x6a6e78, 8);
        playSfx(this, 'sfx_slam', e.hit ? 0.8 : 0.45);
        if (e.hit) this.cameras.main.shake(140, 0.004);
      }),
      ev.on('bossSlammed', (e) => {
        playSfx(this, 'sfx_slam', 1);
        this.cameras.main.shake(220, 0.007);
        this.deepCave?.cracks(e.x, e.y - 2);
        this.fxOnce('fx/dust', e.x, e.y - 4, 3, 420);
      }),
      ev.on('bossChanging', (e) => {
        playSfx(this, 'sfx_rock_fall', 0.7);
        const b = this.sim.state.enemies.actors.find((a) => a.id === e.id);
        if (b) this.burst({ x: b.x, y: b.y - 24 }, 0x8a8a90, 14);
        this.cameras.main.shake(300, 0.003);
      }),
      ev.on('bossCalled', () => playSfx(this, 'sfx_strigoi_hiss', 0.6)),
      ev.on('lampLit', (e) => {
        playSfx(this, 'sfx_fire', 0.7);
        this.burst({ x: e.x, y: e.y - 24 }, 0xffd27a, 8);
      }),
      ev.on('lampSnuffed', (e) => {
        playSfx(this, 'sfx_mist', 0.6);
        this.burst({ x: e.x, y: e.y - 24 }, 0x707480, 8);
      }),
      ev.on('troitaBlessed', () => {
        playSfx(this, 'sfx_task', 0.7);
        const p = this.sim.state.player;
        this.burst({ x: p.x, y: p.y - 14 }, 0xffe9a8, 14);
      }),
      ev.on('shieldBroken', () => {
        const p = this.sim.state.player;
        this.burst({ x: p.x, y: p.y - 12 }, 0xffd860, 14);
        playSfx(this, 'sfx_hit', 0.5);
      }),
      // wolves and the spiriduș (v0.4 stage 3)
      ev.on('packHowl', () => playSfx(this, 'sfx_wolf_howl', 0.8)),
      ev.on('packRouted', () => playSfx(this, 'sfx_wolf_howl', 0.5)),
      ev.on('enemyWindup', (e) => {
        // a wolf about to lunge growls (the warning to hear)
        const a = this.sim.state.enemies.actors.find((x) => x.id === e.id);
        if (a && (a.leader !== undefined || this.content.enemies.byId.get(e.enemy)?.pack)) playSfx(this, 'sfx_wolf_growl', 0.6);
      }),
      ev.on('itemStolen', () => playSfx(this, 'sfx_spiridus_laugh', 0.8)),
      ev.on('thiefCaught', (e) => {
        playSfx(this, 'sfx_poof', 0.8);
        this.fxOnce('fx/dust', e.x, e.y - 4, 3, 420);
        this.burst({ x: e.x, y: e.y - 8 }, 0xf0e0ff, 10);
      }),
      ev.on('thiefEscaped', (e) => e.item && playSfx(this, 'sfx_spiridus_laugh', 0.4)),
      ev.on('pageFound', (e) => !e.quiet && playSfx(this, 'sfx_page', 0.7)),
      // people at work where the player can see (v0.4 stage 3): chips at the tree, a splash where they fish
      ev.on('npcWorked', (e) => {
        if (e.mapId !== this.map.id) return;
        const p = this.sim.state.player;
        const near = Math.max(0, 1 - Math.hypot(p.x - e.x, p.y - e.y) / (16 * 18));
        if (e.activity === 'chop') {
          this.burst({ x: e.x, y: e.y + 2 }, 0xab7646, 4);
          playSfx(this, 'sfx_axe', 0.35 * near);
        } else if (e.activity === 'fish') {
          this.fishingFx?.splash(e.x, e.y + 2);
          playSfx(this, 'sfx_plop', 0.3 * near);
        }
      }),
      ev.on('spotSearched', (e) => {
        playSfx(this, 'sfx_search', 0.6);
        this.burst({ x: e.tile.x * 16 + 8, y: e.tile.y * 16 }, 0xe8d8a8, 6);
      }),
      ev.on('playerHurt', () => {
        this.hurtUntil = this.time.now + this.content.balance.health.invulnerableSeconds * 1000;
        this.cameras.main.shake(140, 0.004);
        playSfx(this, 'sfx_hurt', 0.8);
      }),
      ev.on('poisoned', () => {
        const p = this.sim.state.player;
        this.fxOnce('fx/poison', p.x, p.y - 30, 3, 600);
      }),
      ev.on('nestStirred', (e) => {
        this.shake(e.objectId);
        playSfx(this, 'sfx_buzz', 0.8);
      }),
      ev.on('nestBroken', (e) => {
        playSfx(this, 'sfx_crunch', 0.7);
        this.burst({ x: e.x, y: e.y - 12 }, 0xb8b2a4, 10);
      }),
      ev.on('itemEaten', (e) => {
        playSfx(this, 'sfx_eat');
        this.popup(e.item, e.energy > 0 ? `+${e.energy}` : `${e.energy}`, e.energy > 0 ? '#f0bc60' : '#d0503c');
      }),
    ];
    this.events.once('shutdown', () => {
      this.unbindTouch?.();
      this.unbindTouch = undefined;
      subs.forEach((off) => off());
      this.stopRainSound();
      this.animals?.destroy();
      this.animals = null;
      this.npcs?.destroy();
      this.npcs = null;
      this.wild?.destroy();
      this.wild = null;
      this.enemies?.destroy();
      this.enemies = null;
      this.drawFx?.destroy();
      this.drawFx = null;
      this.heart?.destroy();
      this.heart = null;
      this.deepCave?.destroy();
      this.deepCave = null;
      this.fishingFx = null;
      this.animated.clear();
    });
  }

  private ui(): UIScene | undefined {
    return this.scene.get('UI') as UIScene | undefined;
  }

  private zoom(): number {
    return (this.registry.get(REG.zoom) as number | undefined) ?? 1;
  }

  /** (Re)builds every display object for the player's current map. */
  private buildMap(): void {
    this.deepCave?.destroy();
    this.children.removeAll(true);
    this.objectViews.clear();
    this.groundViews.clear();
    this.renderedRev = -1;
    const p = this.sim.state.player;
    this.map = this.sim.maps.get(p.mapId);
    this.renderedMapId = p.mapId;

    // The map is drawn in chunks: the ground near the camera from the simulation's map data, soil and paths
    // where they are. Phaser's own map loader is not used, so drawn and generated maps work the same way.
    const tm = this.make.tilemap({ tileWidth: TILE, tileHeight: TILE, width: this.map.width, height: this.map.height });
    const sets = this.tilesetsOfMap(this.map.id);
    const tilesets = sets
      .map((ts) => tm.addTilesetImage(ts.name, textureKey.tileset(ts.name), ts.tilewidth ?? TILE, ts.tileheight ?? TILE, ts.margin ?? 0, ts.spacing ?? 0, ts.firstgid))
      .filter((t): t is Phaser.Tilemaps.Tileset => !!t);
    this.tileGids = this.collectTileGids(sets);
    const m = this.map;
    this.groundLayer = new ChunkedTileLayer(tm, tilesets, 'ground', DEPTH.ground, m.width, m.height, CHUNK, (x, y) => m.ground[y * m.width + x] ?? 0);
    this.groundLayer.animations = this.tileAnimations(sets);
    this.soilLayer = new ChunkedTileLayer(tm, tilesets, 'soil', DEPTH.soil, m.width, m.height, CHUNK);
    // Placed paths and tilled soil never share a tile, so they share a depth.
    this.floorLayer = new ChunkedTileLayer(tm, tilesets, 'floor', DEPTH.soil, m.width, m.height, CHUNK);
    this.objectChunks.clear();
    this.shownChunks.clear();
    this.chunkRange = '';
    this.objectsDirty = true;
    this.floorTiles.clear();
    this.floorImages.clear();
    this.renderedFloorRev = -1;
    this.soilTiles.clear();
    this.cropViews.clear();
    this.renderedFarmRev = -1;

    this.target = this.add.graphics().setDepth(DEPTH.target);
    this.ghost = this.add.image(0, 0, '__DEFAULT').setOrigin(0.5, 1).setAlpha(0.55).setVisible(false);
    this.playerShadow = this.add.ellipse(0, 0, 12, 4, 0x20150d, 0.3).setDepth(DEPTH.shadows);
    this.player = this.add.sprite(p.x, p.y, textureKey.character('farmer')).setOrigin(0.5, 1);
    this.toolIcon = this.add.image(0, 0, '__DEFAULT').setVisible(false);
    this.fishingFx = new FishingFx(this, this.sim, { objects: DEPTH.objects, overlay: DEPTH.rain - 1 });
    if (!this.textures.exists(GLOW)) {
      // a soft warm disc, brightest in the middle
      const size = 112;
      const tex = this.textures.createCanvas(GLOW, size, size)!;
      const c = tex.getContext();
      const grad = c.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(255,214,150,0.55)');
      grad.addColorStop(0.5, 'rgba(255,190,120,0.22)');
      grad.addColorStop(1, 'rgba(255,170,100,0)');
      c.fillStyle = grad;
      c.fillRect(0, 0, size, size);
      tex.refresh();
    }
    this.playerGlow = this.add.image(0, 0, GLOW).setDepth(DEPTH.lights).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
    this.caught = null;
    this.animated.clear();
    const nightColor = Phaser.Display.Color.HexStringToColor(this.content.balance.dayNight.nightColor).color;
    // The camera follows the farmer inside the map; full-screen tints cover the whole camera area.
    this.view = cameraBounds(this.map.width * TILE, this.map.height * TILE);
    const cam = this.cameras.main;
    cam.setBounds(this.view.x, this.view.y, this.view.width, this.view.height);
    cam.startFollow(this.player, true);
    cam.setFollowOffset(0, PLAYER_CENTER_OFFSET);
    this.night = this.add.rectangle(this.view.x, this.view.y, this.view.width, this.view.height, nightColor, 0).setOrigin(0).setDepth(DEPTH.night);
    this.debug = this.add.graphics().setDepth(DEPTH.debug);
    this.buildRain();
    this.animals?.destroy();
    this.animals = new AnimalsView(this, this.sim, this.map.id);
    this.npcs?.destroy();
    this.npcs = new NpcsView(this, this.sim, this.map.id);
    const mood = moodOf(this.content, this.map.id);
    this.wild?.destroy();
    this.enemies?.destroy();
    this.enemies = new EnemiesView(this, this.sim, this.map.id);
    this.drawFx?.destroy();
    this.drawFx = new DrawFx(this, this.sim);
    this.heart?.destroy();
    this.heart = new HeartView(this, this.sim, this.map.id, { playEnding: (done) => this.ui()?.playEnding(done) ?? false, player: () => this.player ?? null });
    this.deepCave = new DeepCaveView(this, this.sim, this.map.id);
    this.wild = new WildView(this, this.sim, this.map.id, { outdoor: !this.isDark(), fog: mood.fog ?? 0, wild: this.content.wildlife.rules.regions.includes(this.map.id) });
    this.areaKey = '';
    this.syncArea();
    this.shade = mood.shade ?? 0;
    cam.centerOn(p.x, p.y - PLAYER_CENTER_OFFSET);
    cam.preRender();
    this.syncObjects();
    this.streamChunks();
    this.syncFarm();
    this.syncFloor();
    this.syncPlayer();
  }

  // ------------------------------------------------------------------ placed paths

  /** Redraws placed paths when the building state changed: `<tile>-<mask>` by the mask of neighbours that are not the same path. */
  private syncFloor(): void {
    const building = this.sim.state.building;
    if (building.rev === this.renderedFloorRev) return;
    this.renderedFloorRev = building.rev;
    const paths = pathsOf(this.sim, this.map.id);
    const defs = new Map(this.content.building.paths.map((p) => [p.id, p]));
    const layer = this.floorLayer;
    for (const key of this.floorTiles) {
      if (paths[key]) continue;
      const [x, y] = key.split(',').map(Number) as [number, number];
      layer?.removeTileAt(x, y);
    }
    this.floorTiles.clear();
    for (const [key, image] of this.floorImages) {
      image.destroy();
      this.floorImages.delete(key);
    }
    for (const [key, id] of Object.entries(paths)) {
      const def = defs.get(id);
      if (!def) continue;
      const [x, y] = key.split(',').map(Number) as [number, number];
      // the same path, or the map's own dirt path: placed paths run on into it without an edge
      const same = (nx: number, ny: number) => paths[`${nx},${ny}`] === id || this.isMapPath(nx, ny);
      const mask = (same(x, y - 1) ? 0 : 1) | (same(x + 1, y) ? 0 : 2) | (same(x, y + 1) ? 0 : 4) | (same(x - 1, y) ? 0 : 8);
      const gid = this.tileGids.get(`${def.tile}-${mask}`) ?? this.tileGids.get(def.tile);
      if (gid && layer) {
        layer.putTileAt(gid, x, y);
        this.floorTiles.add(key);
      } else {
        layer?.removeTileAt(x, y);
        this.floorImages.set(key, this.add.image(x * TILE, y * TILE, textureKey.floor(def.tile)).setOrigin(0).setDepth(DEPTH.soil));
      }
    }
    // Dirt-path tiles of the map next to a placed path lose their edge on that side too:
    // redrawn on the floor layer with a mask that counts placed paths as path.
    const pathAt = (ax: number, ay: number) => this.isMapPath(ax, ay) || !!paths[`${ax},${ay}`];
    const joints = new Set<string>();
    for (const key of Object.keys(paths)) {
      const [x, y] = key.split(',').map(Number) as [number, number];
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        const nk = `${nx},${ny}`;
        if (joints.has(nk) || paths[nk] || !this.isMapPath(nx, ny)) continue;
        joints.add(nk);
        const mask = (pathAt(nx, ny - 1) ? 0 : 1) | (pathAt(nx + 1, ny) ? 0 : 2) | (pathAt(nx, ny + 1) ? 0 : 4) | (pathAt(nx - 1, ny) ? 0 : 8);
        const gid = this.tileGids.get(`path-dirt-${mask}`);
        if (gid && layer) {
          layer.putTileAt(gid, nx, ny);
          this.floorTiles.add(nk);
        }
      }
    }
  }

  /** A dirt-path tile drawn in the map itself (not a placed path). */
  private isMapPath(x: number, y: number): boolean {
    const m = this.map;
    return x >= 0 && y >= 0 && x < m.width && y < m.height && m.path[y * m.width + x] === 1;
  }

  // ------------------------------------------------------------------ soil and crops

  /** The map's tilesets: each tileset JSON with its first global tile ID (embedded or external). */
  private tilesetsOfMap(mapId: string): MapTileset[] {
    const sources = [...((this.registry.get(REG.mapSources) as MapSource[] | undefined) ?? []), ...((this.registry.get(REG.worldMaps) as MapSource[] | undefined) ?? [])];
    const source = sources.find((m) => m.id === mapId);
    const refs = ((source?.map as { tilesets?: ({ firstgid: number; source?: string } & Partial<MapTileset>)[] } | undefined)?.tilesets ?? []);
    return refs.map((ref) => (ref.source ? { ...(source?.tilesets?.[ref.source] as MapTileset), firstgid: ref.firstgid } : (ref as MapTileset)));
  }

  /** Animated tiles from the tilesets: a tile `name` with frames `name@1`, `name@2`, ... (water). */
  private tileAnimations(sets: MapTileset[]): Map<number, number[]> {
    const byName = this.collectTileGids(sets);
    const out = new Map<number, number[]>();
    for (const [name, gid] of byName) {
      if (name.includes('@')) continue;
      const frames = [gid];
      for (let k = 1; byName.has(`${name}@${k}`); k++) frames.push(byName.get(`${name}@${k}`)!);
      if (frames.length > 1) out.set(gid, frames);
    }
    return out;
  }

  private collectTileGids(sets: MapTileset[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const ts of sets)
      for (const t of ts.tiles ?? []) {
        const name = t.type || t.class;
        if (name && !out.has(name)) out.set(name, ts.firstgid + t.id);
      }
    return out;
  }

  /** Chunk range around the camera: builds the ground and object sprites there, drops what is far away. */
  private streamChunks(): void {
    const wv = this.cameras.main.worldView;
    const size = CHUNK * TILE;
    const maxX = Math.ceil(this.map.width / CHUNK) - 1;
    const maxY = Math.ceil(this.map.height / CHUNK) - 1;
    const x0 = Math.max(0, Math.floor(wv.x / size) - CHUNK_MARGIN);
    const y0 = Math.max(0, Math.floor(wv.y / size) - CHUNK_MARGIN);
    const x1 = Math.min(maxX, Math.floor((wv.x + Math.max(wv.width, GAME_WIDTH)) / size) + CHUNK_MARGIN);
    const y1 = Math.min(maxY, Math.floor((wv.y + Math.max(wv.height, GAME_HEIGHT)) / size) + CHUNK_MARGIN);
    const range = `${x0},${y0},${x1},${y1}`;
    if (range === this.chunkRange && !this.objectsDirty) return;
    const moved = range !== this.chunkRange;
    this.chunkRange = range;
    const wanted: [number, number][] = [];
    const shown = new Set<string>();
    for (let cy = y0; cy <= y1; cy++)
      for (let cx = x0; cx <= x1; cx++) {
        wanted.push([cx, cy]);
        shown.add(chunkKey(cx, cy));
      }
    if (moved) {
      const keep = new Set<string>();
      for (let cy = y0 - (CHUNK_KEEP - CHUNK_MARGIN); cy <= y1 + (CHUNK_KEEP - CHUNK_MARGIN); cy++)
        for (let cx = x0 - (CHUNK_KEEP - CHUNK_MARGIN); cx <= x1 + (CHUNK_KEEP - CHUNK_MARGIN); cx++) keep.add(chunkKey(cx, cy));
      this.groundLayer?.stream(wanted, keep);
    }
    this.shownChunks = shown;
    this.drawObjects();
  }

  /** Tile for a soil tile: `soil-wet-<mask>` / `soil-tilled-<mask>` by the 4-bit mask of non-soil neighbours, else the plain tile tinted. */
  private soilTile(mask: number, wet: boolean): { gid: number; tint: number } | null {
    const wetGid = wet ? this.tileGids.get(`soil-wet-${mask}`) : undefined;
    if (wetGid) return { gid: wetGid, tint: 0xffffff };
    const gid = this.tileGids.get(`soil-tilled-${mask}`) ?? this.tileGids.get('soil-tilled');
    return gid ? { gid, tint: wet ? WET_TINT : 0xffffff } : null;
  }

  /** Redraws tilled soil and crops when the farming state changed. */
  private syncFarm(): void {
    const farming = this.sim.state.farming;
    if (farming.rev === this.renderedFarmRev) return;
    this.renderedFarmRev = farming.rev;
    const soil = soilOf(this.sim, this.map.id);
    const isSoil = (x: number, y: number) => soil[`${x},${y}`] !== undefined;
    const layer = this.soilLayer;
    if (layer) {
      for (const key of this.soilTiles) {
        if (soil[key]) continue;
        const [x, y] = key.split(',').map(Number) as [number, number];
        layer.removeTileAt(x, y);
      }
      this.soilTiles.clear();
      for (const [key, s] of Object.entries(soil)) {
        const mask = (isSoil(s.x, s.y - 1) ? 0 : 1) | (isSoil(s.x + 1, s.y) ? 0 : 2) | (isSoil(s.x, s.y + 1) ? 0 : 4) | (isSoil(s.x - 1, s.y) ? 0 : 8);
        const choice = this.soilTile(mask, s.wet);
        if (!choice) continue;
        const tile = layer.putTileAt(choice.gid, s.x, s.y);
        if (tile) tile.tint = choice.tint;
        this.soilTiles.add(key);
      }
    }
    const seen = new Set<string>();
    for (const [key, s] of Object.entries(soil)) {
      const def = s.crop && this.content.crops.get(s.crop.id);
      if (!s.crop || !def) continue;
      seen.add(key);
      const texture = textureKey.crop(def.sprite);
      const frames = Math.max(1, this.textures.get(texture).frameTotal - 1);
      const frame = Math.min(cropStage(def, s.crop.age), frames - 1);
      let view = this.cropViews.get(key);
      if (!view || view.image.texture.key !== texture) {
        view?.image.destroy();
        const x = s.x * TILE + TILE / 2;
        const y = (s.y + 1) * TILE;
        view = { key, image: this.add.image(x, y, texture, frame).setOrigin(0.5, 1).setDepth(DEPTH.objects + y - TILE / 2) };
        this.cropViews.set(key, view);
      } else if (view.image.frame.name !== String(frame)) view.image.setFrame(frame);
    }
    for (const [key, view] of this.cropViews) {
      if (seen.has(key)) continue;
      view.image.destroy();
      this.cropViews.delete(key);
    }
  }

  /**
   * Shade under a raised building (stilts, wheels): its own silhouette, flattened onto the ground at its
   * base and nudged right (light from the top left), so the shade has the building's shape.
   */
  private silhouetteShadow(o: WorldObject, sprite: string): Phaser.GameObjects.Image {
    return this.add
      .image(o.x + 2, o.y + 1, textureKey.sprite(sprite), 0)
      .setOrigin(0.5, 1)
      .setScale(1, 0.3)
      .setTintFill(0x20150d)
      .setAlpha(0.32)
      .setDepth(DEPTH.shadows);
  }

  // ------------------------------------------------------------------ weather

  private buildRain(): void {
    this.rainTint = this.add.rectangle(this.view.x, this.view.y, this.view.width, this.view.height, 0x2c3a55, 0).setOrigin(0).setDepth(DEPTH.rain);
    this.rain = this.add
      .particles(0, -8, FX_PIXEL, {
        x: { min: -40, max: GAME_WIDTH + 40 },
        lifespan: { min: 550, max: 1000 },
        speedY: { min: 300, max: 360 },
        speedX: { min: -70, max: -55 },
        scaleX: 0.5,
        scaleY: { min: 2, max: 3 },
        alpha: { start: 0.6, end: 0.3 },
        tint: 0xb4cce0,
        quantity: 3,
        frequency: 18,
        emitting: false,
      })
      .setDepth(DEPTH.rain + 1);
    this.renderedWeather = '';
  }

  /** Rain drops, a darker tint and a looping rain sound while it rains. */
  /** The map shown is underground (the cave): always dark, no weather. */
  private isDark(): boolean {
    return !!this.content.world.maps.find((m) => m.id === this.map.id)?.dark;
  }

  private syncWeather(): void {
    // no rain underground
    const weather = this.isDark() ? 'sunny' : this.sim.state.weather.today;
    const rainy = isWet(weather);
    // drops are emitted along the top of what the camera shows, then fall in world space
    const wv = this.cameras.main.worldView;
    this.rain.setPosition(wv.x, wv.y - 8);
    if (weather !== this.renderedWeather) {
      this.renderedWeather = weather;
      this.rainTint.setFillStyle(this.rainTint.fillColor, rainy ? 0.22 : 0);
      if (rainy) this.rain.start();
      else this.rain.stop();
      // a new day (or a loaded game) starts without the previous weather's drops
      if (!rainy) this.rain.killAll();
      if (rainy) this.startRainSound();
      else this.stopRainSound();
    }
    // Drops freeze while the game is paused and fall again after, rain or not: a pause that ends on a
    // dry morning (sleeping) must not leave the last drops hanging in the air.
    if (this.sim.paused && this.rain.active) this.rain.pause();
    else if (!this.sim.paused && !this.rain.active) this.rain.resume();
  }

  private startRainSound(): void {
    if (this.rainSound || !this.cache.audio.exists(RAIN_SOUND)) return;
    try {
      this.rainSound = this.sound.add(RAIN_SOUND, { loop: true, volume: RAIN_VOLUME * effectsVolume() });
      this.rainSound.play();
    } catch {
      this.rainSound = null;
    }
  }

  private stopRainSound(): void {
    this.rainSound?.stop();
    this.rainSound?.destroy();
    this.rainSound = null;
  }

  // ------------------------------------------------------------------ objects

  /** Creates, replaces and removes object sprites to match the simulation (only when it changed). */
  /** When the world changed: re-index the shown map's objects by chunk and redraw those near the camera. */
  private syncObjects(): void {
    const world = this.sim.state.world;
    if (world.rev === this.renderedRev) return;
    this.renderedRev = world.rev;
    this.objectChunks.clear();
    const size = CHUNK * TILE;
    for (const o of world.maps[this.map.id]?.objects ?? []) {
      const key = chunkKey(Math.floor(o.x / size), Math.floor((o.y - 1) / size));
      let list = this.objectChunks.get(key);
      if (!list) this.objectChunks.set(key, (list = []));
      list.push(o);
    }
    this.objectsDirty = true;
  }

  /** Sprites for the objects in the shown chunks; sprites of objects gone or out of range are dropped. */
  private drawObjects(): void {
    this.objectsDirty = false;
    const seen = new Set<number>();
    for (const key of this.shownChunks)
      for (const o of this.objectChunks.get(key) ?? []) {
        seen.add(o.id);
        let view = this.objectViews.get(o.id);
        if (!view || view.type !== o.type) {
          if (view) this.destroyView(view);
          view = this.createView(o) ?? undefined;
          if (!view) continue;
          this.objectViews.set(o.id, view);
        }
        this.applyLook(view, o, this.lookOf(o));
        this.syncFenceStubs(view, o);
      }
    for (const [id, view] of this.objectViews) {
      if (seen.has(id)) continue;
      this.destroyView(view);
      this.objectViews.delete(id);
    }
  }

  private createView(o: WorldObject): ObjectView | null {
    const def = this.content.objects.get(o.type);
    if (!def) return null;
    // flat things lie under everyone; others sort by their feet (the anchor, or `sortY` above it)
    const depth = def.flat ? DEPTH.flat + o.y / 100_000 : DEPTH.objects + o.y + (def.sortY ?? 0);
    const view: ObjectView = {
      type: o.type,
      image: this.add.image(o.x, o.y, textureKey.sprite(def.sprite)).setOrigin(0.5, 1).setDepth(depth),
    };
    if (def.ground && this.textures.exists(textureKey.sprite(def.ground)))
      view.ground = this.add.image(o.x, o.y, textureKey.sprite(def.ground)).setOrigin(0.5, 1).setDepth(DEPTH.flat + o.y / 100_000);
    if (def.shadow === 'silhouette') view.shadow = this.silhouetteShadow(o, def.sprite);
    else if (def.shadow) view.shadow = this.add.ellipse(o.x, o.y - 1, def.shadow[0], def.shadow[1], 0x20150d, 0.28).setDepth(DEPTH.shadows);
    const lightKey = textureKey.spriteLight(def.sprite);
    if (def.light && this.textures.exists(lightKey))
      view.light = this.add
        .image(o.x, o.y, lightKey, def.frames ? 0 : undefined)
        .setOrigin(0.5, 1)
        .setDepth(DEPTH.lights)
        .setAlpha(0);
    if (def.animation && def.frames) this.animated.set(view, { frames: def.frames, fps: def.animation.fps });
    return view;
  }

  /** Sheet frame (fence connections, gate state, chest lid) and fruit overlay of an object. */
  private lookOf(o: WorldObject): ObjectLook {
    const def = this.content.objects.get(o.type);
    let frame: number | null = null;
    if (def?.frames && def.frame !== undefined) frame = def.frame;
    else if (def?.frames && !def.animation) {
      const gate = gateOf(this.content, o.type);
      const tile = def.connect ? objectTile(this.sim, this.map.id, o) : null;
      const mask = tile ? connectionMask(this.sim, this.map.id, tile) : 0;
      const open = this.sim.state.storage.open;
      if (gate) frame = (isGateVertical(mask) ? 2 : 0) + (gate.isOpen ? 1 : 0);
      else if (def.connect) frame = mask;
      else frame = open && open.mapId === this.map.id && open.objectId === o.id ? 1 : 0;
      frame = Math.min(frame, def.frames - 1);
    }
    const plant = o.fruit ? fruitPlantOf(this.sim, o) : undefined;
    const overlay = plant?.fruit && def ? `${def.sprite}-fruit-${Math.min(o.fruit!, plant.fruit.max)}` : null;
    return { frame, overlay };
  }

  private applyLook(view: ObjectView, o: WorldObject, look: ObjectLook): void {
    if (look.frame !== null && view.image.frame.name !== String(look.frame)) view.image.setFrame(look.frame);
    const key = look.overlay ? textureKey.sprite(look.overlay) : null;
    if (!key || !this.textures.exists(key)) {
      view.overlay?.destroy();
      delete view.overlay;
      return;
    }
    if (!view.overlay) view.overlay = this.add.image(o.x, o.y, key).setOrigin(0.5, 1);
    else if (view.overlay.texture.key !== key) view.overlay.setTexture(key);
    view.overlay.setPosition(view.image.x, view.image.y).setDepth(view.image.depth + 0.5);
  }

  /** Rails from a fence into the building beside it (east or west), drawn just behind the building. */
  private syncFenceStubs(view: ObjectView, o: WorldObject): void {
    view.stubs?.forEach((s) => s.destroy());
    delete view.stubs;
    const def = this.content.objects.get(o.type);
    if (!def?.connect || !def.frames || gateOf(this.content, o.type) || def.frames <= FENCE_RAIL_EW) return;
    const tile = objectTile(this.sim, this.map.id, o);
    for (const dx of [1, -1]) {
      const n = objectAt(this.sim, this.map.id, { x: tile.x + dx, y: tile.y });
      const ndef = n && this.content.objects.get(n.type);
      if (!n || !ndef?.fenceJoin) continue;
      const stub = this.add
        .image(o.x + dx * TILE, o.y, textureKey.sprite(def.sprite), FENCE_RAIL_EW)
        .setOrigin(0.5, 1)
        .setDepth(DEPTH.objects + Math.min(n.y, o.y) - 0.5);
      // east: the left part of the rail; west: the right part
      const frameH = stub.frame.height;
      stub.setCrop(dx > 0 ? 0 : TILE - STUB_REACH, 0, STUB_REACH, frameH);
      (view.stubs ??= []).push(stub);
    }
  }

  private destroyView(view: ObjectView): void {
    this.animated.delete(view);
    view.stubs?.forEach((s) => s.destroy());
    this.tweens.killTweensOf(view.image);
    view.overlay?.destroy();
    view.image.destroy();
    view.shadow?.destroy();
    view.light?.destroy();
    view.ground?.destroy();
  }

  private syncGroundItems(time: number): void {
    const seen = new Set<number>();
    for (const g of this.sim.state.inventory.ground) {
      if (g.mapId !== this.map.id) continue;
      seen.add(g.id);
      let view = this.groundViews.get(g.id);
      if (!view) {
        view = {
          image: this.add.image(g.x, g.y, textureKey.item(g.item)).setOrigin(0.5, 1),
          shadow: this.add.ellipse(g.x, g.y - 1, 8, 3, 0x20150d, 0.3).setDepth(DEPTH.shadows),
          born: time,
        };
        this.groundViews.set(g.id, view);
      }
      const age = time - view.born;
      // Pop out with a small hop, then bob gently.
      const hop = age < 300 ? Math.sin((age / 300) * Math.PI) * 8 : 0;
      const bob = Math.round(Math.sin(age / 280) * 1.2);
      view.image.setPosition(g.x, Math.round(g.y - 1 - hop + bob)).setDepth(DEPTH.objects + g.y);
    }
    for (const [id, view] of this.groundViews) {
      if (seen.has(id)) continue;
      view.image.destroy();
      view.shadow.destroy();
      this.groundViews.delete(id);
    }
  }

  // ------------------------------------------------------------------ feedback

  private tileCentre(tile: TilePos): Vec2 {
    return { x: tile.x * TILE + TILE / 2, y: tile.y * TILE + TILE / 2 };
  }

  private shake(objectId: number): void {
    const view = this.objectViews.get(objectId);
    if (!view) return;
    const x = view.image.x;
    this.tweens.killTweensOf(view.image);
    view.image.x = x;
    const targets = view.overlay ? [view.image, view.overlay] : [view.image];
    this.tweens.add({ targets, x: x + 1, duration: 45, yoyo: true, repeat: 1, onComplete: () => targets.forEach((t) => t.setX(x)) });
  }

  private nextGlint = 0;

  /** Now and then a glint over a spot not yet searched, near the farmer: something is there. */
  private glintSpots(time: number): void {
    if (time < this.nextGlint) return;
    this.nextGlint = time + 900;
    const p = this.sim.state.player;
    const near = objectsOf(this.sim, p.mapId).filter((o) => {
      const s = spotOf(this.sim, p.mapId, o);
      return s && !s.searched && Math.abs(o.x - p.x) < 220 && Math.abs(o.y - p.y) < 140;
    });
    if (!near.length) return;
    const o = near[Math.floor(Math.random() * near.length)]!;
    const def = this.content.objects.get(o.type);
    const h = def ? def.size[1] : 16;
    this.fxOnce('fx/hit', o.x + (Math.random() - 0.5) * 10, o.y - h * (0.35 + Math.random() * 0.3), 3, 360);
  }

  /** A short effect played once in the world (a hit spark, a puff of dust). */
  private fxOnce(sheet: string, x: number, y: number, frames: number, ms: number): void {
    const key = textureKey.sprite(sheet);
    if (!this.textures.exists(key)) return;
    const img = this.add.image(Math.round(x), Math.round(y), key, 0).setDepth(DEPTH.rain - 3);
    for (let i = 1; i < frames; i++) this.time.delayedCall((ms / frames) * i, () => img.active && img.setFrame(i));
    this.time.delayedCall(ms, () => img.destroy());
  }

  private burst(at: Vec2, color: number, count: number): void {
    const emitter = this.add
      .particles(at.x, at.y, FX_PIXEL, {
        speed: { min: 25, max: 75 },
        angle: { min: 200, max: 340 },
        gravityY: 260,
        lifespan: { min: 250, max: 520 },
        scale: { start: 1, end: 0.5 },
        tint: color,
        emitting: false,
      })
      .setDepth(DEPTH.objects + at.y + 9);
    emitter.explode(count);
    this.time.delayedCall(700, () => emitter.destroy());
  }

  private particleColor(type: string): number {
    const hex = this.content.obstacles.get(type)?.particle ?? '#bdb6aa';
    return Phaser.Display.Color.HexStringToColor(hex).color;
  }

  private onHit(objectId: number, type: string, tile: TilePos): void {
    this.shake(objectId);
    this.burst(this.tileCentre(tile), this.particleColor(type), 5);
  }

  private onCleared(type: string, tile: TilePos, leftSomething: boolean): void {
    const at = this.tileCentre(tile);
    this.burst(at, this.particleColor(type), 10);
    const obstacle = this.content.obstacles.get(type);
    const def = this.content.objects.get(type);
    if (!leftSomething || !def || !obstacle?.fallSound) return;
    // The tree falls away from the player.
    playSfx(this, obstacle.fallSound);
    const base = { x: tile.x * TILE + TILE / 2, y: (tile.y + 1) * TILE };
    const falling = this.add.image(base.x, base.y, textureKey.sprite(def.sprite)).setOrigin(0.5, 1).setDepth(DEPTH.objects + base.y + 1);
    const dir = this.sim.state.player.x <= base.x ? 1 : -1;
    this.tweens.add({
      targets: falling,
      angle: 80 * dir,
      alpha: 0,
      duration: 750,
      ease: 'Quad.easeIn',
      onComplete: () => {
        falling.destroy();
        this.burst({ x: base.x + dir * 30, y: base.y - 4 }, this.particleColor(type), 14);
      },
    });
  }

  /** Floating icon and text above the player ("+10" wood). */
  private popup(item: string, label: string, color = '#faf8f0'): void {
    const p = this.sim.state.player;
    const slot = this.popups++;
    const y = p.y - 36 - slot * 11;
    const icon = this.add.image(-5, 0, textureKey.item(item)).setScale(0.75);
    const text = this.add
      .text(4, 0, label, { fontFamily: '"Trebuchet MS", Verdana, sans-serif', fontSize: '8px', color, stroke: '#20150d', strokeThickness: 2 })
      .setOrigin(0, 0.5)
      .setResolution(this.zoom());
    const box = this.add.container(Math.round(p.x), Math.round(y), [icon, text]).setDepth(DEPTH.night - 1);
    this.tweens.add({
      targets: box,
      y: y - 12,
      alpha: { from: 1, to: 0 },
      delay: 500,
      duration: 800,
      onComplete: () => {
        box.destroy();
        this.popups = Math.max(0, this.popups - 1);
      },
    });
  }

  // ------------------------------------------------------------------ input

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

  private selectedCategory(): string | undefined {
    const inv = this.sim.state.inventory;
    const stack = inv.slots[inv.selected];
    return stack ? this.content.items.get(stack.item)?.category : undefined;
  }

  private rodSelected(): boolean {
    const inv = this.sim.state.inventory;
    return !!rodOf(this.content, inv.slots[inv.selected]?.item);
  }

  private audio(): AudioDirector | undefined {
    return this.registry.get(REG.audio) as AudioDirector | undefined;
  }

  /** Held by a strigoi (v0.4 stage 4): a click or Space is a struggle to break free. */
  private struggle(): boolean {
    if (this.sim.paused) return false;
    // ... or caught in the iele's dance (v0.4 stage 6)
    if (this.sim.state.heart?.dance) {
      this.sim.dispatch({ type: 'danceStruggle' });
      return true;
    }
    if (!this.sim.state.enemies.hold) return false;
    this.sim.dispatch({ type: 'struggle' });
    return true;
  }

  /** The rod button: cast, reel the line in, strike (the simulation decides by the phase). */
  private fish(tile?: TilePos): void {
    if (this.sim.paused) return;
    this.sim.dispatch(tile ? { type: 'fish', tile } : { type: 'fish' });
  }

  private useItem(tile: TilePos): void {
    if (this.sim.paused) return;
    this.sim.dispatch({ type: 'useItem', tile });
  }

  private weaponSelected(): boolean {
    return this.selectedCategory() === 'weapon';
  }

  /** Left click with a weapon: swing or shoot toward the pointer. */
  private attack(pointer: Phaser.Input.Pointer = this.input.activePointer): void {
    if (this.sim.paused) return;
    this.sim.dispatch({ type: 'attack', dir: this.aimAt(pointer) });
  }

  /** From the farmer's chest toward the pointer. */
  private aimAt(pointer: Phaser.Input.Pointer): Vec2 {
    if (this.touchUse && this.touchAim) return this.touchAim;
    const p = this.sim.state.player;
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    return { x: world.x - p.x, y: world.y - (p.y - 10) };
  }

  /** A bow or sling in hand (one that is drawn and let go). */
  private drawSelected(): boolean {
    return !!heldWeapon(this.sim)?.draw;
  }

  private startDraw(pointer: Phaser.Input.Pointer = this.input.activePointer): void {
    if (this.sim.paused || this.sim.state.combat.draw) return;
    this.sim.dispatch({ type: 'drawStart', dir: this.aimAt(pointer) });
  }

  private releaseDraw(pointer: Phaser.Input.Pointer = this.input.activePointer): void {
    // paused, the draw waits held (the next press and release shoots)
    if (!this.sim.state.combat.draw || this.sim.paused) return;
    this.sim.dispatch({ type: 'release', dir: this.aimAt(pointer) });
  }

  /** While drawn, the aim follows the pointer (also when the farmer walks and the camera with him). */
  private aimDraw(): void {
    const dr = this.sim.state.combat.draw;
    if (!dr || this.sim.paused) return;
    const d = this.aimAt(this.input.activePointer);
    const len = Math.hypot(d.x, d.y);
    if (len < 1) return;
    if (Math.abs(d.x / len - dr.dir.x) + Math.abs(d.y / len - dr.dir.y) > 0.01) this.sim.dispatch({ type: 'drawAim', dir: d });
  }

  /** Space with a weapon: roll the way the farmer walks (or faces). */
  private dodge(): void {
    if (this.sim.paused) return;
    const d = this.readDirection();
    this.sim.dispatch(d.x || d.y ? { type: 'dodge', dir: d } : { type: 'dodge' });
  }

  /** Space: interact with the tile in front (door), otherwise use the selected item on it; with a weapon, roll. */
  private actInFront(): void {
    if (this.sim.paused || this.struggle()) return;
    const tile = this.frontTile();
    if (this.weaponSelected()) {
      // a door ahead still opens; otherwise Space is the dodge roll
      if (!this.sim.dispatch({ type: 'interact', tile }).ok) this.dodge();
      return;
    }
    if (this.rodSelected()) {
      // with the line out, Space is the rod button; otherwise a door ahead still opens
      if (this.sim.state.fishing.action || !this.sim.dispatch({ type: 'interact', tile }).ok) this.fish();
      return;
    }
    if (!this.sim.dispatch({ type: 'interact', tile }).ok) this.useItem(tile);
  }

  /** Right click: interact with the target tile (door, harvest); with something edible selected and nothing to interact with, eat. */
  private rightClick(): void {
    if (this.sim.paused) return;
    if (this.sim.dispatch({ type: 'interact', tile: this.currentTarget() }).ok) return;
    const inv = this.sim.state.inventory;
    const stack = inv.slots[inv.selected];
    if (stack && isEdible(this.content, stack.item)) this.sim.dispatch({ type: 'eat' });
  }

  /** Holding the mouse button or Space keeps swinging the selected tool. */
  private repeatUse(): void {
    // holding the button with a bow or sling draws it again once the last shot is away
    if (this.drawSelected()) {
      if (!this.sim.paused && !isFighting(this.sim) && ((this.holdingUse && this.input.activePointer.leftButtonDown()) || this.touchUse)) this.startDraw();
      return;
    }
    // holding the button keeps swinging a weapon
    if (this.weaponSelected()) {
      if (!this.sim.paused && !isFighting(this.sim) && ((this.holdingUse && this.input.activePointer.leftButtonDown()) || this.touchUse)) this.attack();
      return;
    }
    if (this.sim.paused || isSwinging(this.sim) || this.selectedCategory() !== 'tool' || this.rodSelected() || this.sim.state.energy.current <= 0) return;
    if (this.holdingUse && this.input.activePointer.leftButtonDown()) this.useItem(this.currentTarget());
    else if (this.keys.space.isDown || this.touchUse) this.useItem(this.frontTile());
  }

  private readDirection(): Vec2 {
    const k = this.keys;
    const x = (k.right.isDown || k.d.isDown ? 1 : 0) - (k.left.isDown || k.a.isDown ? 1 : 0);
    const y = (k.down.isDown || k.s.isDown ? 1 : 0) - (k.up.isDown || k.w.isDown ? 1 : 0);
    if (x || y) return { x, y };
    const stick = getTouch()?.stick;
    return stick && (stick.x || stick.y) ? stickDirection(stick) : { x, y };
  }

  /** The on-screen buttons (touch play): the action button is Space or a click, the talk button a right click. */
  private bindTouch(): void {
    const touch = getTouch();
    if (!touch) return;
    this.unbindTouch = touch.bind({
      useDown: () => this.touchUseDown(),
      useAim: (aim) => {
        this.touchAim = { x: aim.x, y: aim.y };
        this.aimDraw();
      },
      useUp: (aim) => {
        if (aim) this.touchAim = { x: aim.x, y: aim.y };
        this.releaseDraw();
        this.touchUse = false;
        this.touchAim = null;
      },
      interact: () => this.touchInteract(),
      roll: () => {
        if (!this.struggle()) this.dodge();
      },
      sneak: () => {
        if (!this.sim.paused) this.sim.dispatch({ type: 'sneak' });
      },
    });
  }

  private touchUseDown(): void {
    this.touchUse = true;
    this.touchAim = this.defaultTouchAim();
    if (this.sim.paused || this.struggle()) return;
    // a weapon swings or a bow draws the way the farmer walks or faces; anything else is Space
    if (this.drawSelected()) this.startDraw();
    else if (this.weaponSelected()) {
      if (!this.sim.dispatch({ type: 'interact', tile: this.frontTile() }).ok) this.attack();
    } else this.actInFront();
  }

  /** The talk button: talk, open, harvest or look in front; with nothing there and food in hand, eat. */
  private touchInteract(): void {
    if (this.sim.paused || this.struggle()) return;
    if (this.sim.dispatch({ type: 'interact', tile: this.frontTile() }).ok) return;
    const inv = this.sim.state.inventory;
    const stack = inv.slots[inv.selected];
    if (stack && isEdible(this.content, stack.item)) this.sim.dispatch({ type: 'eat' });
  }

  /** The stick's way if a thumb is on it, else the way the farmer faces. */
  private defaultTouchAim(): Vec2 {
    const stick = getTouch()?.stick;
    if (stick && (stick.x || stick.y)) return { x: stick.x, y: stick.y };
    return FACING_VEC[this.sim.state.player.facing];
  }

  /** Where the draw ring shows: at the pointer, or by touch out along the aim at a good shooting distance. */
  private drawRingPoint(): Phaser.Math.Vector2 | null {
    if (!this.sim.state.combat.draw) return null;
    if (this.touchUse && this.touchAim) {
      const p = this.sim.state.player;
      const len = Math.hypot(this.touchAim.x, this.touchAim.y) || 1;
      return new Phaser.Math.Vector2(p.x + (this.touchAim.x / len) * TOUCH_RING_DISTANCE, p.y - 10 + (this.touchAim.y / len) * TOUCH_RING_DISTANCE);
    }
    return this.cameras.main.getWorldPoint(this.input.activePointer.x, this.input.activePointer.y);
  }

  override update(time: number, delta: number): void {
    const dir = this.readDirection();
    const run = this.keys.shift.isDown || !!getTouch()?.stick.run;
    if (dir.x !== this.lastDir.x || dir.y !== this.lastDir.y || run !== this.lastRun) {
      this.sim.dispatch({ type: 'move', dir, run });
      this.lastDir = dir;
      this.lastRun = run;
    }
    this.aimDraw();
    this.sim.update(delta);
    this.repeatUse();
    this.syncReel();
    this.animateObjects(time);
    if (this.sim.state.player.mapId !== this.renderedMapId) this.buildMap();
    this.syncObjects();
    this.streamChunks();
    // slow water: a new frame every WATER_FRAME_MS
    const waterFrame = Math.floor(time / WATER_FRAME_MS);
    if (waterFrame !== this.waterFrame) {
      this.waterFrame = waterFrame;
      this.groundLayer?.animate(waterFrame);
    }
    (this.ripples ??= new WaterRipples(this)).update(time, this.map, this.cameras.main.worldView);
    this.syncFarm();
    this.syncFloor();
    this.syncWeather();
    this.syncGroundItems(time);
    this.animals?.sync(time);
    this.npcs?.sync(time);
    this.wild?.sync(time, delta);
    this.enemies?.sync(time);
    this.drawFx?.sync(time, this.drawRingPoint(), this.map.id);
    this.heart?.sync(time, delta);
    this.deepCave?.sync(time);
    this.glintSpots(time);
    if (time >= this.areaCheckAt) {
      this.areaCheckAt = time + 500;
      this.syncArea();
    }
    (this.registry.get(REG.audio) as AudioDirector | undefined)?.tick(delta);
    this.syncPlayer();
    this.drawTarget();
    this.drawNight();
    this.drawDebug();
  }

  // ------------------------------------------------------------------ player

  private startSwing(tool: string): void {
    const anim = this.content.items.get(tool)?.tool?.animation ?? '';
    const choice = chooseAnim('farmer', this.sheet, anim, this.sim.state.player.facing);
    this.swing = { start: this.time.now, tool, animated: !!choice };
    if (choice) {
      this.player.setFlipX(choice.flipX);
      this.player.play(choice.key);
    } else {
      this.toolIcon.setTexture(textureKey.item(tool)).setVisible(true);
    }
  }

  /** Placeholder swing for a missing tool row: idle frame, a small bob, and the tool icon arcing in front. */
  private drawPlaceholderSwing(progress: number): number {
    const p = this.sim.state.player;
    const idle = chooseAnim('farmer', this.sheet, 'walk', p.facing);
    if (idle) {
      this.player.anims.stop();
      this.player.setFlipX(idle.flipX).setFrame(firstFrameOf(this, 'farmer', this.sheet, idle.key.slice('farmer.'.length)));
    }
    const bob = -Math.round(Math.sin(progress * Math.PI) * 2);
    const side = p.facing === 'left' ? -1 : 1;
    const offsets = { right: [8, -14], left: [-8, -14], down: [4, -10], up: [-3, -20] } as const;
    const [ox, oy] = offsets[p.facing];
    this.toolIcon
      .setPosition(Math.round(p.x + ox), Math.round(p.y + oy + bob + progress * 6))
      .setAngle(side * (-70 + progress * 130))
      .setFlipX(side < 0)
      .setDepth(DEPTH.objects + p.y + (p.facing === 'up' ? -1 : 1));
    return bob;
  }

  private syncPlayer(): void {
    const p = this.sim.state.player;
    let bob = 0;
    if (this.swing) {
      const ms = this.content.balance.tools.swingSeconds * 1000;
      const progress = (this.time.now - this.swing.start) / ms;
      if (progress >= 1 && !isSwinging(this.sim)) {
        this.swing = null;
        this.toolIcon.setVisible(false);
      } else if (!this.swing.animated) bob = this.drawPlaceholderSwing(Math.min(1, progress));
    }
    this.player.setPosition(Math.round(p.x), Math.round(p.y) + bob).setDepth(DEPTH.objects + p.y);
    this.fadeOccluders(p);
    this.playerShadow.setPosition(Math.round(p.x), Math.round(p.y) - 1);
    const feet = { x: Math.round(p.x), y: Math.round(p.y) };
    const fishing = this.fishingFx?.sync(this.time.now, feet, this.map.id) ?? false;
    if (this.caught && (this.time.now > this.caught.until || p.moving)) {
      this.caught.icon.destroy();
      this.caught = null;
    }
    if (this.caught) {
      const t = (this.caught.until - this.time.now) / CATCH_SHOW_MS;
      this.caught.icon.setPosition(feet.x, feet.y - 34 - Math.round(Math.sin((1 - t) * Math.PI * 3) * 1.5)).setDepth(DEPTH.rain - 1);
    }
    if (fishing || this.caught) {
      // standing still, facing the water (the rod is drawn by FishingFx)
      this.heading = null;
      const idle = chooseAnim('farmer', this.sheet, 'walk', p.facing);
      if (idle) {
        this.player.anims.stop();
        this.player.setFlipX(idle.flipX).setFrame(firstFrameOf(this, 'farmer', this.sheet, idle.key.slice('farmer.'.length)));
      }
      return;
    }
    if (this.swing) {
      this.heading = null; // after a tool swing the farmer stands in the swing's facing
      return;
    }
    // hit: a red flash
    if (this.time.now < this.hurtUntil && Math.floor(this.time.now / 70) % 2 === 0) this.player.setTint(0xff7060);
    else this.player.clearTint();
    if (this.syncFight()) return;
    const walking = p.moving && !this.sim.paused;
    // diagonal walking uses its own rows; standing still keeps the last diagonal pose
    if (walking) this.heading = p.input.x !== 0 && p.input.y !== 0 ? { x: Math.sign(p.input.x), y: Math.sign(p.input.y) } : null;
    // sneaking: the crouched rows (no diagonals), the first frame while standing
    const anim = (p.sneaking ? chooseAnim('farmer', this.sheet, 'sneak', p.facing) : null) ?? chooseWalk('farmer', this.sheet, p.facing, this.heading);
    if (!anim) return;
    this.player.setFlipX(anim.flipX);
    if (walking) {
      if (this.player.anims.currentAnim?.key !== anim.key || !this.player.anims.isPlaying) this.player.play(anim.key, true);
      // the legs keep up with the pace: faster when running, slower when exhausted
      const exhausted = (this.sim.state.energy?.current ?? 1) <= 0;
      this.player.anims.timeScale = exhausted ? this.content.balance.energy.exhaustedSpeedMultiplier : p.running ? this.content.balance.player.runMultiplier : 1;
    } else {
      this.player.anims.stop();
      const row = anim.key.slice('farmer.'.length);
      this.player.setFrame(firstFrameOf(this, 'farmer', this.sheet, row));
    }
  }

  /** Swings, shots and rolls play the farmer's fighting rows; returns true while one does. */
  private syncFight(): boolean {
    const c = this.sim.state.combat;
    const p = this.sim.state.player;
    let row: string | null = null;
    let seconds = 0.3;
    // a bow or sling drawn (v0.4 combat tuning): its row's draw frame held, the full-draw frame once full
    const drawn = c.draw && this.content.weapons.byItem.get(c.draw.weapon);
    if (c.draw && drawn?.draw) {
      const pose = drawn.draw.pose;
      this.posePlayer(drawn.anim, c.draw.held >= drawn.draw.full ? pose.full : pose.draw);
      return true;
    }
    // let go: the release frame, then the bow lowered
    const shot = c.swing && this.content.weapons.byItem.get(c.swing.weapon);
    if (c.swing && shot?.draw) {
      this.posePlayer(shot.anim, c.swing.t < shot.seconds * 0.6 ? shot.draw.pose.release : 0);
      return true;
    }
    if (c.dodge) {
      row = 'roll';
      seconds = this.content.weapons.rules.dodgeSeconds;
    } else if (c.swing) {
      const w = this.content.weapons.byItem.get(c.swing.weapon);
      if (w) {
        row = w.anim;
        seconds = w.seconds;
      }
    }
    if (!row) return false;
    this.heading = null;
    const side = p.facing === 'left' || p.facing === 'right';
    let key = `farmer.${row}-${side ? 'right' : p.facing}`;
    // until the bow rows are drawn (sheet 22), the bow borrows the sling's pull and release
    if (row === 'bow' && !this.anims.exists(key)) key = `farmer.sling-${side ? 'right' : p.facing}`;
    this.player.setFlipX(p.facing === 'left');
    if (this.anims.exists(key) && this.player.anims.currentAnim?.key !== key) this.player.play({ key, duration: seconds * 1000, repeat: 0 });
    this.player.anims.timeScale = 1;
    return true;
  }

  /** One frame of one of the farmer's fighting rows, facing his way (left mirrors right). */
  private posePlayer(anim: string, frame: number): void {
    const p = this.sim.state.player;
    this.heading = null;
    const side = p.facing === 'left' || p.facing === 'right';
    let row = `${anim}-${side ? 'right' : p.facing}`;
    if (!this.sheet.rows.includes(row)) row = `sling-${side ? 'right' : p.facing}`;
    this.player.anims.stop();
    this.player.setFlipX(p.facing === 'left').setFrame(firstFrameOf(this, 'farmer', this.sheet, row) + frame);
  }

  /** Mini-game: holding the mouse button or Space lifts the bar; the state is sent when it changes. */
  private syncReel(): void {
    const a = this.sim.state.fishing.action;
    const pressed = (this.holdingUse && this.input.activePointer.leftButtonDown()) || this.keys.space.isDown || this.touchUse;
    const hold = a?.phase === 'reeling' && pressed && !this.sim.paused;
    if (hold === this.lastReel) return;
    this.lastReel = hold;
    this.sim.dispatch({ type: 'reel', hold });
  }

  /** Lit fires and other looping objects: the frame for this moment, the glow in step. */
  private animateObjects(time: number): void {
    for (const [view, a] of this.animated) {
      const frame = Math.floor((time * a.fps) / 1000) % a.frames;
      if (view.image.frame.name !== String(frame)) view.image.setFrame(frame);
      if (view.light && view.light.frame.name !== String(frame) && view.light.texture.frameTotal > a.frames) view.light.setFrame(frame);
    }
  }

  /** The catch, held up over the farmer's head for a moment. */
  private holdUp(item: string): void {
    this.caught?.icon.destroy();
    const key = textureKey.item(item);
    if (!this.textures.exists(key)) return;
    this.caught = { until: this.time.now + CATCH_SHOW_MS, icon: this.add.image(0, 0, key) };
  }

  /** Whether the selected item is placed or planted on a tile, and if it fits there. */
  private placementAt(tile: TilePos): { ok: boolean; object?: string } | null {
    const inv = this.sim.state.inventory;
    const item = inv.slots[inv.selected]?.item;
    if (!item) return null;
    if (isPlaceable(this.content, item)) {
      const object = this.content.building.placeables.find((p) => p.item === item)?.object;
      return { ok: placementProblem(this.sim, this.map.id, item, tile) === null, ...(object ? { object } : {}) };
    }
    const tree = treeForSeed(this.sim, item);
    if (tree) return { ok: plantingProblem(this.sim, this.map.id, item, tile) === null, object: tree.stages[0]!.object };
    return null;
  }

  private drawTarget(): void {
    const t = this.currentTarget();
    this.target.clear();
    this.ghost.setVisible(false);
    if (this.sim.paused || this.sim.state.fishing.action) return;
    // a drawn bow or sling aims at the pointer, not at a tile (the draw shows its own ring)
    if (this.sim.state.combat.draw) return;
    if (this.rodSelected()) {
      // where the bobber would land: a ring on the water
      const p = this.sim.state.player;
      const land = castTarget(this.content, this.map, playerTile(p, TILE), p.facing, this.mouseTile ?? undefined);
      if (land) this.target.lineStyle(1, 0xfaf8f0, 0.8).strokeEllipse(land.x * TILE + 8, land.y * TILE + 9, 11, 6);
      return;
    }
    const place = this.placementAt(t);
    if (!place) {
      this.target.lineStyle(1, 0xfaf8f0, 0.85).strokeRect(t.x * TILE + 0.5, t.y * TILE + 0.5, TILE - 1, TILE - 1);
      this.target.fillStyle(0xfaf8f0, 0.12).fillRect(t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2);
      return;
    }
    // Placement preview: green where it fits, red where it does not; buildings show their whole footprint.
    const color = place.ok ? 0x93c04f : 0xd36a43;
    const item = this.sim.state.inventory.slots[this.sim.state.inventory.selected]?.item ?? '';
    const foot = isPlaceable(this.content, item) ? placementFootprint(this.sim, item, t, TILE) : { topLeft: t, tiles: [t] };
    for (const f of foot.tiles) this.target.fillStyle(color, 0.35).fillRect(f.x * TILE, f.y * TILE, TILE, TILE);
    const fw = foot.tiles.length ? Math.max(...foot.tiles.map((f) => f.x)) - foot.topLeft.x + 1 : 1;
    const fh = foot.tiles.length ? Math.max(...foot.tiles.map((f) => f.y)) - foot.topLeft.y + 1 : 1;
    this.target.lineStyle(1, color, 1).strokeRect(foot.topLeft.x * TILE + 0.5, foot.topLeft.y * TILE + 0.5, fw * TILE - 1, fh * TILE - 1);
    const def = place.object ? this.content.objects.get(place.object) : undefined;
    if (place.ok && def) {
      const at = fw > 1 || fh > 1 ? anchorForTile(foot.topLeft, TILE, def) : { x: t.x * TILE + TILE / 2, y: (t.y + 1) * TILE };
      this.ghost
        .setTexture(textureKey.sprite(def.sprite), def.frames ? 0 : undefined)
        .setPosition(at.x, at.y)
        .setDepth(DEPTH.objects + at.y)
        .setVisible(true);
    }
  }

  /**
   * A glow is drawn over the night tint, so it would paint over a farmer standing in front of the
   * thing that glows: it eases out while they do, and back when they step away.
   */
  /**
   * Trees, big bushes and buildings drawn in front of the farmer turn see-through while they cover him, so he
   * is never lost behind a canopy. A box test picks the candidates; the picture's own pixels decide, so the
   * empty corners of a sprite never fade it.
   */
  private fadeOccluders(p: { x: number; y: number }): void {
    // which things cover him changes only when he moves or the sprites change
    const key = `${Math.round(p.x)},${Math.round(p.y)},${this.objectViews.size},${this.renderedRev}`;
    const moved = key !== this.fadeKey;
    this.fadeKey = key;
    for (const view of this.objectViews.values()) {
      const img = view.image;
      if (moved || view.fadeTarget === undefined) {
        const def = this.content.objects.get(view.type);
        const front = def && !def.flat && img.displayHeight >= OCCLUDER_MIN_HEIGHT && img.y + (def.sortY ?? 0) > p.y;
        view.fadeTarget = front && this.covers(img, p) ? OCCLUDER_ALPHA : 1;
      }
      const target = view.fadeTarget;
      const cur = view.fade ?? 1;
      if (cur === target) continue;
      const next = cur + Math.sign(target - cur) * Math.min(Math.abs(target - cur), 0.07);
      view.fade = next;
      img.setAlpha(next);
      view.overlay?.setAlpha(next);
      for (const s of view.stubs ?? []) s.setAlpha(next);
    }
  }

  /** True when an opaque pixel of the picture lies on the farmer's body (standing at `p`). */
  private covers(img: Phaser.GameObjects.Image, p: { x: number; y: number }): boolean {
    const left = img.x - img.displayWidth * img.originX;
    const top = img.y - img.displayHeight * img.originY;
    if (p.x + 6 < left || p.x - 6 > left + img.displayWidth || p.y < top || p.y - 26 > top + img.displayHeight) return false;
    for (const [dx, dy] of BODY_POINTS) {
      const lx = Math.floor((p.x + dx - left) / img.scaleX);
      const ly = Math.floor((p.y + dy - top) / img.scaleY);
      if (lx < 0 || ly < 0 || lx >= img.frame.width || ly >= img.frame.height) continue;
      const alpha = this.textures.getPixelAlpha(img.flipX ? img.frame.width - 1 - lx : lx, ly, img.texture.key, img.frame.name);
      if ((alpha ?? 0) > 96) return true;
    }
    return false;
  }

  private lightShown(view: ObjectView, p: { x: number; y: number }): number {
    const img = view.image;
    const def = this.content.objects.get(view.type);
    const feet = img.y + (def?.sortY ?? 0);
    const w = img.displayWidth / 2;
    const inFront = (def?.flat || p.y > feet) && Math.abs(p.x - img.x) < w + 6 && p.y - 28 < img.y && p.y > img.y - img.displayHeight;
    const target = inFront ? 0 : 1;
    const cur = view.lightShown ?? 1;
    const next = cur + Math.sign(target - cur) * Math.min(Math.abs(target - cur), 0.08);
    view.lightShown = next;
    return next;
  }

  /** Music and ambience: the map's, or those of the part of it the farmer is in (the village, v0.4 stage 4). */
  private syncArea(): void {
    if (!this.map) return;
    const p = this.sim.state.player;
    const area = areaAt(this.content, this.map.id, this.sim.state.seed, { x: Math.floor(p.x / TILE), y: Math.floor((p.y - 1) / TILE) });
    const key = `${this.map.id}:${area ?? ''}`;
    if (key === this.areaKey) return;
    this.areaKey = key;
    const own = moodOf(this.content, this.map.id);
    const region = this.content.regions.get(this.map.id);
    const village = area === 'village' && region ? this.content.biomes.get(region.biome)?.village?.mood : undefined;
    // the old Codru (v0.4 stage 6) has its own mood too
    const old = area === 'oldForest' && region ? this.content.biomes.get(region.biome)?.oldForest?.mood : undefined;
    (this.registry.get(REG.audio) as AudioDirector | undefined)?.setMood({ ...own, ...village, ...old });
  }

  private drawNight(): void {
    const cfg = this.content.balance.dayNight;
    const dark = this.isDark();
    const f = dark ? 1 : nightFactor(this.sim.state.time.minute, cfg);
    // underground: a lighter shade than night, and the farmer's own small light
    // under the trees of the Codru it is darker by day too
    // (the deep cave draws its own pitch dark, cut open by light)
    this.night.setFillStyle(this.night.fillColor, dark ? (this.deepCave?.pitch ? 0 : CAVE_SHADE) : 1 - (1 - f * cfg.nightMaxAlpha) * (1 - this.shade * (1 - f)));
    const p = this.sim.state.player;
    // the farmer's own light: underground always; at night the lantern he carries (warmer, golden when blessed)
    const lantern = carriedLight(this.sim);
    const glow = dark || (!!lantern && f > 0.05);
    const scale = lantern ? (lantern.radius * 32) / 112 : 1;
    this.playerGlow
      ?.setVisible(glow)
      .setPosition(Math.round(p.x), Math.round(p.y) - 12)
      .setScale(scale)
      // (in the deep cave's pitch dark the lantern's own light cut through it is enough: a softer glow)
      .setAlpha(dark ? (this.deepCave?.pitch ? 0.4 : 1) : Math.min(1, f * 1.2))
      .setTint(lantern?.blessed ? 0xfff0b0 : 0xffffff);
    // in the dim old Codru (v0.4 stage 6) the glowing mushrooms show by day too
    const glowFloor = this.areaKey.endsWith(':oldForest') ? 0.55 : 0;
    for (const view of this.objectViews.values()) if (view.light) view.light.setAlpha(Math.max(f, glowFloor) * this.lightShown(view, p));
    // Music fades and birds give way to crickets with the same curve as the tint.
    (this.registry.get(REG.audio) as AudioDirector | undefined)?.setNight(f);
    setLoopVolume(this.rainSound, RAIN_VOLUME * effectsVolume());
  }

  private drawDebug(): void {
    const g = this.debug;
    g.clear();
    const m = this.map;
    // only the tiles on screen: maps can be far larger than the view
    const wv = this.cameras.main.worldView;
    const tx0 = Math.max(0, Math.floor(wv.x / TILE));
    const ty0 = Math.max(0, Math.floor(wv.y / TILE));
    const tx1 = Math.min(m.width, Math.ceil((wv.x + wv.width) / TILE) + 1);
    const ty1 = Math.min(m.height, Math.ceil((wv.y + wv.height) / TILE) + 1);
    if (this.registry.get(REG.showGrid)) {
      g.lineStyle(1, 0xfaf8f0, 0.18);
      for (let x = tx0; x <= tx1; x++) g.lineBetween(x * TILE, ty0 * TILE, x * TILE, ty1 * TILE);
      for (let y = ty0; y <= ty1; y++) g.lineBetween(tx0 * TILE, y * TILE, tx1 * TILE, y * TILE);
    }
    if (this.registry.get(REG.showCollision)) {
      g.fillStyle(0xd36a43, 0.35);
      for (let y = ty0; y < ty1; y++) for (let x = tx0; x < tx1; x++) if (m.blocked[y * m.width + x]) g.fillRect(x * TILE, y * TILE, TILE, TILE);
      g.fillStyle(0x5a9aa8, 0.3);
      for (const z of m.zones) if (z.width > 0) g.fillRect(z.x, z.y, z.width, z.height);
      const p = this.sim.state.player;
      const c = this.content.balance.player.collider;
      g.lineStyle(1, 0xfff1bf, 1).strokeRect(p.x - c.w / 2, p.y - c.h, c.w, c.h);
    }
  }
}
