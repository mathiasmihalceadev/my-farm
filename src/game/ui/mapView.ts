import type Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { questMarker, fogGrid, isPath, isWater, objectsOf, type Simulation } from '../../sim';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { playSfx } from '../audio';
import type { Panel, Rect, UiKit } from './slotGrid';

const MAP_PAUSE = 'menu.map';
/** Frames of ui/map-markers.png. */
const MARKER = { house: 0, cross: 1, cave: 2, mill: 3, campfire: 4, fish: 5, npc: 6, question: 7, player: 8 } as const;

const COLOURS = {
  grass: [109, 143, 60],
  grass2: [101, 135, 56],
  water: [61, 109, 154],
  path: [201, 164, 106],
  tree: [58, 92, 40],
  bush: [84, 120, 50],
  rock: [142, 138, 128],
  building: [138, 90, 58],
  fog: [205, 190, 150],
  fogDark: [190, 174, 134],
} as const;

/**
 * The map (M): the current map drawn one pixel per tile (ground, water, trail, trees, rocks, buildings),
 * fog over the parts of a generated region not explored yet, and markers for the player, the way home
 * and the lake. Pauses the game while open.
 */
export class MapView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private image!: Phaser.GameObjects.Image;
  private title!: Phaser.GameObjects.Text;
  private markers: Phaser.GameObjects.Image[] = [];
  private player!: Phaser.GameObjects.Image;
  private area: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private drawn: { mapId: string; rev: number; fog: string } | null = null;
  private scale = 1;
  private origin = { x: 0, y: 0 };
  isOpen = false;

  constructor(
    private readonly kit: UiKit,
    private readonly sim: Simulation,
    private readonly i18n: I18n,
    private readonly content: Content,
  ) {
    this.scene = kit.scene;
    this.build();
  }

  private build(): void {
    const s = this.scene;
    const x = 24;
    const y = 10;
    const w = GAME_WIDTH - 48;
    const h = GAME_HEIGHT - 20;
    const hasPanel = s.textures.exists(textureKey.ui('map-panel'));
    const frame = hasPanel ? s.add.nineslice(x, y, textureKey.ui('map-panel'), undefined, w, h, 16, 16, 16, 16).setOrigin(0) : this.kit.panel(x, y, w, h);
    this.title = this.kit.text(x + w / 2, y + 7, '', 9).setOrigin(0.5, 0);
    const hint = this.kit.text(x + w - 12, y + h - 13, this.i18n.t('map.hint'), 6, '#6e5a44').setOrigin(1, 0);
    this.area = { x: x + 14, y: y + 22, w: w - 28, h: h - 38 };
    this.image = s.add.image(0, 0, '__WHITE').setOrigin(0);
    this.player = s.add.image(0, 0, textureKey.ui('map-markers'), MARKER.player);
    this.container = s.add.container(0, 0, [frame, this.title, hint, this.image, this.player]).setDepth(75).setVisible(false);
    this.kit.target('map.close', () => (this.isOpen ? { x: x + w - 20, y: y + 2, w: 18, h: 16 } : null));
  }

  covers(): boolean {
    return this.isOpen;
  }

  /** A click anywhere closes the map. */
  pointerDown(): void {
    this.close();
  }

  pointerMove(): void {}

  pointerUp(): void {}

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.sim.dispatch({ type: 'pause', reason: MAP_PAUSE });
    this.redraw();
    this.container.setVisible(true);
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.container.setVisible(false);
    this.sim.dispatch({ type: 'resume', reason: MAP_PAUSE });
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  /** Keeps the player marker in place (and redraws when the map changed). */
  update(): void {
    if (!this.isOpen) return;
    const p = this.sim.state.player;
    if (this.drawn?.mapId !== p.mapId) this.redraw();
    const ts = this.sim.maps.get(p.mapId).tileSize;
    this.player.setPosition(this.origin.x + (p.x / ts) * this.scale, this.origin.y + ((p.y - 4) / ts) * this.scale);
    this.player.setAngle({ right: 0, down: 90, left: 180, up: -90 }[p.facing]);
  }

  private redraw(): void {
    const sim = this.sim;
    const mapId = sim.state.player.mapId;
    const map = sim.maps.get(mapId);
    const fog = fogGrid(sim, mapId);
    const fogText = sim.state.exploration.maps[mapId] ?? '';
    const rev = sim.state.world.rev;
    this.title.setText(this.i18n.t(`maps.${mapId}` as I18nKey));
    if (!this.drawn || this.drawn.mapId !== mapId || this.drawn.rev !== rev || this.drawn.fog !== fogText) {
      const key = 'map:minimap';
      if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
      const tex = this.scene.textures.createCanvas(key, map.width, map.height)!;
      const ctx = tex.getContext();
      const img = ctx.createImageData(map.width, map.height);
      const put = (i: number, c: readonly number[]) => {
        img.data[i * 4] = c[0]!;
        img.data[i * 4 + 1] = c[1]!;
        img.data[i * 4 + 2] = c[2]!;
        img.data[i * 4 + 3] = 255;
      };
      for (let y = 0; y < map.height; y++)
        for (let x = 0; x < map.width; x++) {
          const i = y * map.width + x;
          put(i, isWater(map, x, y) ? COLOURS.water : isPath(map, x, y) ? COLOURS.path : (x * 7 + y * 13) % 5 === 0 ? COLOURS.grass2 : COLOURS.grass);
        }
      for (const o of objectsOf(sim, mapId)) {
        const def = this.content.objects.get(o.type);
        if (!def) continue;
        const obstacle = this.content.obstacles.get(o.type);
        const colour = def.size[1] >= 64 && def.size[0] <= 96 && obstacle?.tools.includes('tool.axe')
          ? COLOURS.tree
          : obstacle?.tools.includes('tool.pickaxe')
            ? COLOURS.rock
            : def.size[0] >= 48 && !obstacle
              ? COLOURS.building
              : def.solid && def.size[0] >= 32
                ? COLOURS.bush
                : null;
        if (!colour) continue;
        const tx = Math.floor(o.x / map.tileSize);
        const ty = Math.floor((o.y - 1) / map.tileSize);
        const wTiles = colour === COLOURS.building ? Math.round(def.size[0] / map.tileSize) : 1;
        const hTiles = colour === COLOURS.building ? Math.max(1, Math.round(def.collision.h / map.tileSize)) : 1;
        for (let dy = 0; dy < hTiles; dy++)
          for (let dx = 0; dx < wTiles; dx++) {
            const x = tx - Math.floor(wTiles / 2) + dx;
            const y = ty - dy;
            if (x >= 0 && y >= 0 && x < map.width && y < map.height) put(y * map.width + x, colour);
          }
      }
      if (fog)
        for (let y = 0; y < map.height; y++)
          for (let x = 0; x < map.width; x++) {
            const c = Math.floor(x / fog.cell) + Math.floor(y / fog.cell) * fog.cols;
            if (!fog.explored[c]) put(y * map.width + x, (x + y) % 3 === 0 ? COLOURS.fogDark : COLOURS.fog);
          }
      ctx.putImageData(img, 0, 0);
      tex.refresh();
      this.image.setTexture(key);
      this.drawn = { mapId, rev, fog: fogText };
    }
    const scale = Math.min(this.area.w / map.width, this.area.h / map.height);
    this.scale = scale >= 1 ? Math.floor(scale) : scale;
    const dw = map.width * this.scale;
    const dh = map.height * this.scale;
    this.origin = { x: Math.round(this.area.x + (this.area.w - dw) / 2), y: Math.round(this.area.y + (this.area.h - dh) / 2) };
    this.image.setPosition(this.origin.x, this.origin.y).setDisplaySize(dw, dh);
    this.placeMarkers(mapId);
    this.update();
  }

  /** The way home (exit zones) and the lake, where they have been seen. */
  private placeMarkers(mapId: string): void {
    for (const m of this.markers) m.destroy();
    this.markers = [];
    const map = this.sim.maps.get(mapId);
    const ts = map.tileSize;
    const seen = (x: number, y: number) => {
      const fog = fogGrid(this.sim, mapId);
      if (!fog) return true;
      return fog.explored[Math.floor(x / fog.cell) + Math.floor(y / fog.cell) * fog.cols] === 1;
    };
    const add = (frame: number, tx: number, ty: number) => {
      if (!seen(tx, ty)) return;
      const m = this.scene.add.image(this.origin.x + (tx + 0.5) * this.scale, this.origin.y + (ty + 0.5) * this.scale, textureKey.ui('map-markers'), frame);
      this.container.addAt(m, this.container.length - 1);
      this.markers.push(m);
    };
    for (const z of map.zones) {
      const cx = Math.floor((z.x + z.width / 2) / ts);
      const cy = Math.floor((z.y + z.height / 2) / ts);
      if (z.type === 'exit') add(MARKER.house, cx, cy);
      else if (z.type === 'water' && z.name === 'lake') add(MARKER.fish, cx, cy);
      else if (z.type === 'door') add(MARKER.house, cx, cy);
    }
    // special places once seen: crosses, the cave, the mill, the camp, the treasure
    const MARKS: Record<string, number> = { cross: MARKER.cross, cave: MARKER.cave, camp: MARKER.campfire, dig: MARKER.question };
    for (const [id, at] of Object.entries(this.sim.state.places.at)) {
      if (at.mapId !== mapId) continue;
      const p = this.content.places.get(id);
      const o = objectsOf(this.sim, mapId).find((x) => x.id === at.objectId);
      if (!p || !o) continue;
      const frame = p.id === 'site.mill' ? MARKER.mill : MARKS[p.kind];
      if (frame !== undefined) add(frame, Math.floor(o.x / ts), Math.floor((o.y - 1) / ts));
    }
    // people out today; a "?" for someone with a quest to offer or to hand in
    for (const a of Object.values(this.sim.state.npcs.actors)) {
      if (a.mapId !== mapId) continue;
      add(questMarker(this.sim, a.id) ? MARKER.question : MARKER.npc, Math.floor(a.x / ts), Math.floor((a.y - 1) / ts));
    }
  }
}
