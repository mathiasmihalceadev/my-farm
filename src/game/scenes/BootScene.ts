import Phaser from 'phaser';
import { loadContent, type Content } from '../../content';
import { detectLanguage, I18n } from '../../i18n';
import { createSimulation, type MapSource } from '../../sim';
import { assetPath, availableSounds, CharacterSheetSchema, fruitOverlaySprites, hasAsset, resolveAssetPath, textureKey, type CharacterSheet } from '../assets';
import { createCharacterAnimations } from '../characters';
import { FLYING_SHEETS } from '../wildView';
import { HEART_IMAGES, HEART_SHEETS } from '../heartView';
import { GAME_HEIGHT, GAME_WIDTH, REG } from '../config';
import { ensurePlaceholderTextures } from '../placeholders';
import { followZoom } from '../scaling';
import { AudioDirector, setEffectsVolume } from '../audio';
import { createBrowserSaveStore } from '../saveStore';
import { installFullscreenPreference, startNewGame } from '../session';
import { browserStorage, loadSettings, SettingsStore } from '../settings';
import { installTouch } from '../touch/install';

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

/**
 * Loads and validates content and assets, sets up the shared services (settings, audio,
 * save storage), then shows the title screen (or starts a new game with `?start=new`).
 */
/** Every character sheet animals are drawn with (variants and their `bare` looks). */
/** Character sheets besides the farmer's: farm animals and the people (and animals) of the world. */
function animalSheets(content: Content): string[] {
  const out = new Set<string>();
  for (const a of content.animals.values()) for (const v of a.variants) for (const s of [v.sprite, v.bare]) if (s) out.add(s);
  for (const n of content.npcs.values()) out.add(n.sprite);
  for (const w of content.wildlife.species.values()) out.add(w.sprite);
  for (const f of FLYING_SHEETS) out.add(f);
  for (const e of content.enemies.byId.values()) out.add(e.sprite);
  // v0.4 stage 6: a boss's other sheets (its phases, at peace), the iele, roots, wisps, grandfather
  for (const e of content.enemies.byId.values()) for (const s of [...(e.boss?.phases ?? []).map((p) => p.sprite), e.boss?.peace?.sprite]) if (s) out.add(s);
  for (const s of HEART_SHEETS) out.add(s);
  // v0.4 stage 5: a boss's other forms have their own sheets
  for (const e of content.enemies.byId.values()) for (const f of e.boss?.forms ?? []) out.add(f.sprite);
  return [...out];
}

const ITEM_ATLAS = { key: 'atlas:items', png: 'atlas/items.png', json: 'atlas/items.json' };
/** The journal's ink sketches, packed by the build like the item icons (see vite.config.ts). */
const JOURNAL_ATLAS = { key: 'atlas:journal', png: 'atlas/journal.png', json: 'atlas/journal.json' };

/** Each sketch of the journal atlas becomes its own `journal/<name>` sprite texture, as if loaded alone. */
function splitJournalAtlas(scene: Phaser.Scene): void {
  if (!scene.textures.exists(JOURNAL_ATLAS.key)) return;
  const atlas = scene.textures.get(JOURNAL_ATLAS.key);
  for (const name of atlas.getFrameNames()) {
    const key = textureKey.sprite(`journal/${name}`);
    const f = atlas.get(name);
    if (!scene.textures.exists(key)) scene.textures.addSpriteSheetFromAtlas(key, { atlas: JOURNAL_ATLAS.key, frame: name, frameWidth: f.width, frameHeight: f.height });
  }
}

/** Each icon of the item atlas becomes its own `item:<id>` texture (sharing the atlas picture), as if loaded alone. */
function splitItemAtlas(scene: Phaser.Scene): void {
  if (!scene.textures.exists(ITEM_ATLAS.key)) return;
  const atlas = scene.textures.get(ITEM_ATLAS.key);
  for (const name of atlas.getFrameNames()) {
    const key = textureKey.item(name);
    const f = atlas.get(name);
    if (!scene.textures.exists(key)) scene.textures.addSpriteSheetFromAtlas(key, { atlas: ITEM_ATLAS.key, frame: name, frameWidth: f.width, frameHeight: f.height });
  }
}

export class BootScene extends Phaser.Scene {
  private content!: Content;
  private i18n!: I18n;
  private settings!: SettingsStore;
  private status!: Phaser.GameObjects.Text;
  private failed = false;
  /** Animal character sheets that loaded, by sprite path (animals/chicken). */
  private animalSheets = new Map<string, CharacterSheet>();

  constructor() {
    super('Boot');
  }

  preload(): void {
    followZoom(this);
    const storage = browserStorage();
    this.settings = new SettingsStore(loadSettings(storage), storage);
    this.i18n = new I18n(detectLanguage(location.search, this.settings.value.lang));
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
    for (const name of animalSheets(this.content)) if (hasAsset(assetPath.spriteMeta(name))) this.load.json(`meta:${name}`, assetPath.spriteMeta(name));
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
      if (def.ground && !sprites.has(def.ground) && hasAsset(assetPath.sprite(def.ground))) {
        sprites.add(def.ground);
        this.load.image(textureKey.sprite(def.ground), assetPath.sprite(def.ground));
      }
      if (def.light && hasAsset(assetPath.spriteLight(def.sprite))) {
        // the glow of an animated or multi-frame sprite has the same frames
        if (def.frames) this.load.spritesheet(textureKey.spriteLight(def.sprite), assetPath.spriteLight(def.sprite), { frameWidth: def.size[0], frameHeight: def.size[1] });
        else this.load.image(textureKey.spriteLight(def.sprite), assetPath.spriteLight(def.sprite));
      }
    }
    for (const tree of this.content.trees.values()) {
      const grown = tree.fruit && this.content.objects.get(tree.stages[tree.stages.length - 1]!.object);
      if (!grown || !tree.fruit) continue;
      for (const name of fruitOverlaySprites(grown.sprite, tree.fruit.max))
        if (hasAsset(assetPath.sprite(name))) this.load.image(textureKey.sprite(name), assetPath.sprite(name));
    }
    // ambient ripple rings on water: three 24×16 frames
    if (hasAsset(assetPath.sprite('fx/ripple'))) this.load.spritesheet(textureKey.sprite('fx/ripple'), assetPath.sprite('fx/ripple'), { frameWidth: 24, frameHeight: 16 });
    for (const name of ['book', 'map-panel', 'fish-meter', 'fish-zone', 'fish-icon', 'alert', 'progress-frame', 'progress-fill'])
      if (hasAsset(assetPath.ui(name))) this.load.image(textureKey.ui(name), assetPath.ui(name));
    // fishing: the bobber (floating, dipped), splash rings and the shadow of a fish
    const sheets: [string, number, number][] = [
      ['fx/bobber', 8, 8],
      ['fx/splash', 16, 16],
      ['fx/hit', 16, 16],
      ['fx/dust', 16, 16],
      ['fx/poison', 8, 16],
    ];
    // fireflies glow over the night tint
    if (hasAsset(assetPath.spriteLight('wild/firefly'))) this.load.spritesheet(textureKey.spriteLight('wild/firefly'), assetPath.spriteLight('wild/firefly'), { frameWidth: 8, frameHeight: 8 });
    for (const [name, w, h] of sheets) if (hasAsset(assetPath.sprite(name))) this.load.spritesheet(textureKey.sprite(name), assetPath.sprite(name), { frameWidth: w, frameHeight: h });
    if (hasAsset(assetPath.sprite('fx/fish-shadow'))) this.load.image(textureKey.sprite('fx/fish-shadow'), assetPath.sprite('fx/fish-shadow'));
    // combat: things in flight, hearts and conditions
    for (const name of ['weapons/stone', 'weapons/arrow']) if (hasAsset(assetPath.sprite(name))) this.load.image(textureKey.sprite(name), assetPath.sprite(name));
    for (const name of HEART_IMAGES) if (hasAsset(assetPath.sprite(name))) this.load.image(textureKey.sprite(name), assetPath.sprite(name));
    // v0.4 stage 5: a spider's web glob in flight
    for (const name of ['deepcave/web-glob']) if (hasAsset(assetPath.sprite(name))) this.load.image(textureKey.sprite(name), assetPath.sprite(name));
    // the journal's ink sketches (v0.4): one atlas when the build packed them, else one file each
    const journalAtlas = hasAsset(JOURNAL_ATLAS.json);
    if (journalAtlas) this.load.atlas(JOURNAL_ATLAS.key, assetPath.map(JOURNAL_ATLAS.png), assetPath.map(JOURNAL_ATLAS.json));
    const sketches = new Set([...this.content.story.pages.map((p) => p.sketch), ...this.content.onboarding.intro.panels.map((p) => p.sketch)]);
    if (!journalAtlas)
      for (const sketch of sketches) {
        const name = `journal/${sketch}`;
        if (hasAsset(assetPath.sprite(name))) this.load.image(textureKey.sprite(name), assetPath.sprite(name));
      }
    // the opening story (v0.4 onboarding): each panel's full illustration when there is one
    for (const p of this.content.onboarding.intro.panels)
      for (const pic of p.pictures) if (pic !== 'title' && hasAsset(assetPath.ui(pic))) this.load.image(textureKey.ui(pic), assetPath.ui(pic));
    if (hasAsset(assetPath.ui('boss-bar'))) this.load.image(textureKey.ui('boss-bar'), assetPath.ui('boss-bar'));
    if (hasAsset(assetPath.ui('hearts'))) this.load.spritesheet(textureKey.ui('hearts'), assetPath.ui('hearts'), { frameWidth: 12, frameHeight: 11 });
    if (hasAsset(assetPath.ui('status'))) this.load.spritesheet(textureKey.ui('status'), assetPath.ui('status'), { frameWidth: 12, frameHeight: 12 });
    // conversations: the box, the name plate, the arrow, quest marks over heads, friendship hearts, portraits
    for (const name of ['dialog', 'nameplate', 'next-arrow', 'quest-turnin']) if (hasAsset(assetPath.ui(name))) this.load.image(textureKey.ui(name), assetPath.ui(name));
    if (hasAsset(assetPath.ui('quest-mark'))) this.load.spritesheet(textureKey.ui('quest-mark'), assetPath.ui('quest-mark'), { frameWidth: 8, frameHeight: 16 });
    if (hasAsset(assetPath.ui('heart'))) this.load.spritesheet(textureKey.ui('heart'), assetPath.ui('heart'), { frameWidth: 16, frameHeight: 16 });
    for (const n of this.content.npcs.values())
      if (n.portrait && hasAsset(assetPath.portrait(n.portrait))) this.load.spritesheet(textureKey.portrait(n.portrait), assetPath.portrait(n.portrait), { frameWidth: 48, frameHeight: 48 });
    if (hasAsset(assetPath.ui('map-markers'))) this.load.spritesheet(textureKey.ui('map-markers'), assetPath.ui('map-markers'), { frameWidth: 16, frameHeight: 16 });
    for (const name of ['coin', 'title', 'logo']) if (hasAsset(assetPath.ui(name))) this.load.image(textureKey.ui(name), assetPath.ui(name));
    // item icons: one atlas when the build packed them (see vite.config.ts), else one file each
    if (hasAsset(ITEM_ATLAS.json)) this.load.atlas(ITEM_ATLAS.key, assetPath.map(ITEM_ATLAS.png), assetPath.map(ITEM_ATLAS.json));
    else
      for (const item of this.content.items.values()) {
        if (hasAsset(assetPath.item(item.id))) this.load.image(textureKey.item(item.id), assetPath.item(item.id));
      }
    for (const crop of this.content.crops.values()) {
      if (hasAsset(assetPath.crop(crop.sprite))) this.load.spritesheet(textureKey.crop(crop.sprite), assetPath.crop(crop.sprite), { frameWidth: crop.frame[0], frameHeight: crop.frame[1] });
    }
    // Effects (sfx_), music (music_) and ambience (amb_).
    for (const [key, path] of availableSounds('')) this.load.audio(key, path);
  }

  create(): void {
    if (this.failed) return;
    try {
      splitItemAtlas(this);
      splitJournalAtlas(this);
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
      for (const name of animalSheets(this.content)) {
        const meta = this.cache.json.get(`meta:${name}`) as unknown;
        if (!meta || !hasAsset(assetPath.sprite(name))) continue;
        const s = CharacterSheetSchema.parse(meta);
        this.animalSheets.set(name, s);
        this.load.spritesheet(textureKey.character(name), assetPath.sprite(name), { frameWidth: s.frame[0], frameHeight: s.frame[1] });
      }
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
      // Fail at boot, not at "New game", if a map does not fit the content.
      createSimulation(this.content, sources, 1);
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
      for (const [name, s] of this.animalSheets) {
        createCharacterAnimations(this, name, s, true);
        this.registry.set(`sheet:${name}`, s);
      }

      const audio = new AudioDirector(this.game);
      const applyVolumes = () => {
        setEffectsVolume(this.settings.value.sfx);
        audio.setMusicVolume(this.settings.value.music);
        audio.apply();
      };
      applyVolumes();
      this.settings.onChange(applyVolumes);
      installFullscreenPreference(this.game, this.settings);
      installTouch(this.settings, this.i18n);

      this.registry.set(REG.content, this.content);
      this.registry.set(REG.i18n, this.i18n);
      this.registry.set(REG.mapSources, sources);
      this.registry.set(REG.settings, this.settings);
      this.registry.set(REG.audio, audio);
      this.registry.set(REG.saves, createBrowserSaveStore());
      this.registry.set(REG.lastSavedDay, null);
      this.registry.set('sheet:farmer', sheet);
      this.registry.set(REG.showGrid, false);
      this.registry.set(REG.showCollision, false);
      if (new URLSearchParams(location.search).get('start') === 'new') startNewGame(this).catch((e: unknown) => this.fail(e));
      else this.scene.start('Title');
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
