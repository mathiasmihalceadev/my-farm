import Phaser from 'phaser';
import { loadContent, type Content } from '../../content';
import { browserLanguage, I18n } from '../../i18n';
import { createSimulation, type MapSource } from '../../sim';
import { assetPath, availableSounds, CharacterSheetSchema, fruitOverlaySprites, hasAsset, resolveAssetPath, textureKey, type CharacterSheet } from '../assets';
import { createCharacterAnimations } from '../characters';
import { GAME_HEIGHT, GAME_WIDTH, REG } from '../config';
import { ensurePlaceholderTextures } from '../placeholders';
import { followZoom } from '../scaling';

interface TilesetRef {
  firstgid: number;
  source?: string;
}
interface LoadedMap {
  id: string;
  file: string;
  json: { tilesets: TilesetRef[] } & Record<string, unknown>;
  tilesetPaths: Map<string, string>;
}

/** Loads and validates content and assets, builds the simulation, then starts World and UI. */
export class BootScene extends Phaser.Scene {
  private content!: Content;
  private i18n!: I18n;
  private status!: Phaser.GameObjects.Text;
  private failed = false;

  constructor() {
    super('Boot');
  }

  preload(): void {
    followZoom(this);
    this.i18n = new I18n(browserLanguage());
    document.title = this.i18n.t('app.title');
    document.documentElement.lang = this.i18n.lang;
    this.status = this.add
      .text(GAME_WIDTH / 2, GAME_HEIGHT / 2, this.i18n.t('boot.loading'), { fontFamily: 'sans-serif', fontSize: '10px', color: '#ece8dc', align: 'center' })
      .setOrigin(0.5)
      .setResolution((this.registry.get(REG.zoom) as number) ?? 1);
    try {
      this.content = loadContent();
    } catch (e) {
      this.fail(e);
      return;
    }
    for (const m of this.content.world.maps) this.load.json(`map:${m.id}`, assetPath.map(m.file));
    this.load.json('meta:farmer', assetPath.spriteMeta('farmer'));
    // Optional art and sounds load only if present; missing ones get placeholders or stay silent.
    const sprites = new Set<string>();
    for (const def of this.content.objects.values()) {
      if (sprites.has(def.sprite)) continue;
      sprites.add(def.sprite);
      if (hasAsset(assetPath.sprite(def.sprite))) {
        // Sheets (fence connections, gate states, chest lid): frames of `size`, left to right.
        if (def.frames) this.load.spritesheet(textureKey.sprite(def.sprite), assetPath.sprite(def.sprite), { frameWidth: def.size[0], frameHeight: def.size[1] });
        else this.load.image(textureKey.sprite(def.sprite), assetPath.sprite(def.sprite));
      }
      if (def.light && hasAsset(assetPath.spriteLight(def.sprite))) this.load.image(textureKey.spriteLight(def.sprite), assetPath.spriteLight(def.sprite));
    }
    for (const tree of this.content.trees.values()) {
      const grown = tree.fruit && this.content.objects.get(tree.stages[tree.stages.length - 1]!.object);
      if (!grown || !tree.fruit) continue;
      for (const name of fruitOverlaySprites(grown.sprite, tree.fruit.max))
        if (hasAsset(assetPath.sprite(name))) this.load.image(textureKey.sprite(name), assetPath.sprite(name));
    }
    if (hasAsset(assetPath.ui('coin'))) this.load.image(textureKey.ui('coin'), assetPath.ui('coin'));
    for (const item of this.content.items.values()) {
      if (hasAsset(assetPath.item(item.id))) this.load.image(textureKey.item(item.id), assetPath.item(item.id));
    }
    for (const crop of this.content.crops.values()) {
      if (hasAsset(assetPath.crop(crop.sprite))) this.load.spritesheet(textureKey.crop(crop.sprite), assetPath.crop(crop.sprite), { frameWidth: 16, frameHeight: 16 });
    }
    for (const [key, path] of availableSounds()) this.load.audio(key, path);
  }

  create(): void {
    if (this.failed) return;
    try {
      const maps = this.content.world.maps.map((m): LoadedMap => {
        const json = this.cache.json.get(`map:${m.id}`) as LoadedMap['json'] | undefined;
        if (!json) throw new Error(`missing map file ${m.file}`);
        return { id: m.id, file: assetPath.map(m.file), json, tilesetPaths: new Map() };
      });
      // Phase 2: external tilesets referenced by the maps.
      for (const m of maps)
        for (const ref of m.json.tilesets) {
          if (!ref.source) continue;
          const path = resolveAssetPath(m.file, ref.source);
          m.tilesetPaths.set(ref.source, path);
          this.load.json(`tsj:${path}`, path);
        }
      this.load.once(Phaser.Loader.Events.COMPLETE, () => this.loadImages(maps));
      this.load.start();
    } catch (e) {
      this.fail(e);
    }
  }

  /** Phase 3: tileset images and the farmer sheet (frame size comes from its JSON). */
  private loadImages(maps: LoadedMap[]): void {
    try {
      const sheet = CharacterSheetSchema.parse(this.cache.json.get('meta:farmer'));
      this.load.spritesheet(textureKey.character('farmer'), assetPath.sprite('farmer'), { frameWidth: sheet.frame[0], frameHeight: sheet.frame[1] });
      const tilesets = this.tilesetsOf(maps);
      for (const [path, ts] of tilesets) this.load.image(textureKey.tileset(ts.name), resolveAssetPath(path, ts.image));
      this.load.once(Phaser.Loader.Events.COMPLETE, () => this.finish(maps, sheet));
      this.load.start();
    } catch (e) {
      this.fail(e);
    }
  }

  private tilesetsOf(maps: LoadedMap[]): Map<string, { name: string; image: string } & Record<string, unknown>> {
    const out = new Map<string, { name: string; image: string } & Record<string, unknown>>();
    for (const m of maps)
      for (const path of m.tilesetPaths.values()) {
        const ts = this.cache.json.get(`tsj:${path}`) as ({ name: string; image: string } & Record<string, unknown>) | undefined;
        if (!ts) throw new Error(`missing tileset ${path}`);
        out.set(path, ts);
      }
    return out;
  }

  private finish(maps: LoadedMap[], sheet: CharacterSheet): void {
    try {
      if (!this.textures.exists(textureKey.character('farmer'))) throw new Error(`missing ${assetPath.sprite('farmer')}`);
      const tilesets = this.tilesetsOf(maps);
      const sources: MapSource[] = maps.map((m) => {
        const external: Record<string, unknown> = {};
        for (const [source, path] of m.tilesetPaths) external[source] = tilesets.get(path);
        return { id: m.id, map: m.json, tilesets: external };
      });
      const seedParam = Number(new URLSearchParams(location.search).get('seed'));
      const sim = createSimulation(this.content, sources, Number.isInteger(seedParam) && seedParam > 0 ? seedParam : undefined);
      const placeholders = ensurePlaceholderTextures(this, this.content);
      if (placeholders.length) console.info(`[my-farm] placeholder art for: ${placeholders.join(', ')}`);

      // Phaser only reads embedded tilesets: register a copy of each map with tilesets inlined.
      for (const m of maps) {
        const embedded = {
          ...m.json,
          tilesets: m.json.tilesets.map((ref) => (ref.source ? { ...tilesets.get(m.tilesetPaths.get(ref.source)!), firstgid: ref.firstgid } : ref)),
        };
        this.cache.tilemap.add(m.id, { format: Phaser.Tilemaps.Formats.TILED_JSON, data: embedded });
      }
      createCharacterAnimations(this, 'farmer', sheet);

      this.registry.set(REG.content, this.content);
      this.registry.set(REG.i18n, this.i18n);
      this.registry.set(REG.sim, sim);
      this.registry.set('sheet:farmer', sheet);
      this.registry.set(REG.showGrid, false);
      this.registry.set(REG.showCollision, false);
      this.scene.start('World');
      this.scene.launch('UI');
    } catch (e) {
      this.fail(e);
    }
  }

  private fail(error: unknown): void {
    this.failed = true;
    const message = error instanceof Error ? error.message : String(error);
    console.error(error);
    this.status?.setText(this.i18n.t('boot.error', { message })).setWordWrapWidth(GAME_WIDTH - 40);
  }
}
