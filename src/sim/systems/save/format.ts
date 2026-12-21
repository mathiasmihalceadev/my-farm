import { z } from 'zod';
import type { Content } from '../../../content';
import { SAVE_VERSION, Simulation } from '../../core/simulation';
import type { System } from '../../core/system';
import type { TilePos } from '../../core/types';
import type { MapSource } from '../map/map';
import type { ItemStack } from '../inventory';
import type { WorldObject } from '../world';
import { GENERATOR_VERSION } from '../worldgen';
import { MAP_LAYERS, type SaveContext } from './layers';
import { migrateSave, SAVE_FORMAT, SaveError } from './migrations';

/** Chunks are CHUNK_SIZE x CHUNK_SIZE tiles; key `cx,cy` (chunk coordinates). */
export const CHUNK_SIZE = 32;

/** The differences from a map's authored content inside one chunk. */
export interface ChunkSave {
  /** Tiled IDs (`ref`) of authored objects that are gone. */
  removed?: number[];
  /** Objects added in play, and authored objects that changed (they keep their `ref`). */
  objects?: WorldObject[];
  /** Per-map layers (soil, paths, ground, ...), by layer ID. */
  [layer: string]: unknown[] | undefined;
}

export interface MapSave {
  chunks: Record<string, ChunkSave>;
}

/** The save file. See docs/SAVE_FORMAT.md. */
export interface SaveData {
  format: typeof SAVE_FORMAT;
  version: number;
  /** World seed: a loaded game is rebuilt from the same seed before the diff is applied. */
  seed: number;
  /**
   * World generator version the generated maps were made with. If the generator changed since, those
   * maps come out differently from the seed, so their saved differences are dropped (with a warning).
   */
  worldgen?: number;
  /** Real time of the save (ISO 8601), informative only. */
  savedAt?: string;
  /** Global state slices (time, player, inventory, energy, economy, weather, tasks, rng, ...). */
  global: Record<string, Record<string, unknown>>;
  /** Per map ID: differences from the map's authored/generated content, grouped by chunk. */
  world: Record<string, MapSave>;
}

const ObjectSaveSchema = z.looseObject({ id: z.number().int().positive(), type: z.string(), x: z.number(), y: z.number(), ref: z.number().int().optional() });
const ChunkSaveSchema = z
  .object({ removed: z.array(z.number().int()).optional(), objects: z.array(ObjectSaveSchema).optional() })
  .catchall(z.array(z.unknown()));
export const SaveDataSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  version: z.literal(SAVE_VERSION),
  seed: z.number().int().nonnegative(),
  worldgen: z.number().int().positive().optional(),
  savedAt: z.string().optional(),
  global: z.record(z.string(), z.record(z.string(), z.unknown())),
  world: z.record(z.string(), z.object({ chunks: z.record(z.string().regex(/^-?\d+,-?\d+$/), ChunkSaveSchema) })),
});

/** State slices that are never saved: pause reasons, open windows, a swing in progress. */
const TRANSIENT_SLICES = new Set(['version', 'seed', 'pause', 'tools', 'shop', 'storage', 'cooking', 'combat']);
/** Fields of saved slices that are left out: derived, transient (debug speed, input) or stored per map. */
const OMITTED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  time: ['timeScale'],
  player: ['moving', 'input', 'running', 'runTime'],
  fishing: ['action', 'hold'],
  npcs: ['actors', 'talking'],
  inventory: ['ground'],
  world: ['maps', 'rev'],
  farming: ['maps', 'rev'],
  building: ['maps', 'rev'],
  animals: ['maps', 'rev'],
};
/** Fields of a world object that do not by themselves make it differ from the authored one. */
const BASE_OBJECT_FIELDS = new Set(['id', 'type', 'x', 'y', 'ref']);

export const chunkKey = (tile: TilePos): string => `${Math.floor(tile.x / CHUNK_SIZE)},${Math.floor(tile.y / CHUNK_SIZE)}`;

/** Tile of an object's anchor (bottom-centre), which picks its chunk. */
function anchorTile(o: { x: number; y: number }, tileSize: number): TilePos {
  return { x: Math.floor(o.x / tileSize), y: Math.floor((o.y - 1) / tileSize) };
}

const slices = (ctx: SaveContext) => ctx.state as unknown as Record<string, unknown>;
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

// ------------------------------------------------------------------ saving

/** The whole game as plain JSON-safe data. Pure: reads the state, changes nothing. */
export function serializeGame(ctx: SaveContext, savedAt?: string): SaveData {
  const global: SaveData['global'] = {};
  for (const [key, value] of Object.entries(slices(ctx))) {
    if (TRANSIENT_SLICES.has(key) || !isRecord(value)) continue;
    const omit = new Set(OMITTED_FIELDS[key] ?? []);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (!omit.has(k) && v !== undefined) out[k] = structuredClone(v);
    global[key] = out;
  }
  const world: SaveData['world'] = {};
  for (const mapId of ctx.maps.ids()) {
    const chunks = mapDiff(ctx, mapId);
    if (Object.keys(chunks).length) world[mapId] = { chunks };
  }
  const save: SaveData = { format: SAVE_FORMAT, version: SAVE_VERSION, seed: ctx.state.seed, worldgen: GENERATOR_VERSION, global, world };
  if (savedAt) save.savedAt = savedAt;
  return save;
}

/** A map's state as differences from its authored content, grouped by chunk. */
export function mapDiff(ctx: SaveContext, mapId: string): Record<string, ChunkSave> {
  const map = ctx.maps.get(mapId);
  const chunks: Record<string, ChunkSave> = {};
  const chunk = (tile: TilePos) => (chunks[chunkKey(tile)] ??= {});

  const authored = new Map(map.objects.map((o) => [o.id, o]));
  const present = new Set<number>();
  for (const o of ctx.state.world.maps[mapId]?.objects ?? []) {
    const source = o.ref === undefined ? undefined : authored.get(o.ref);
    if (source) {
      present.add(source.id);
      const pristine =
        o.type === source.type &&
        o.x === source.x &&
        o.y === source.y &&
        Object.entries(o).every(([k, v]) => v === undefined || BASE_OBJECT_FIELDS.has(k));
      if (pristine) continue;
    }
    (chunk(anchorTile(o, map.tileSize)).objects ??= []).push(structuredClone(o));
  }
  for (const a of map.objects) if (!present.has(a.id)) (chunk(anchorTile(a, map.tileSize)).removed ??= []).push(a.id);

  for (const layer of MAP_LAYERS)
    for (const { tile, entry } of layer.collect(ctx, mapId)) {
      const c = chunk(tile);
      ((c[layer.id] as unknown[] | undefined) ??= []).push(entry);
    }
  return chunks;
}

// ------------------------------------------------------------------ loading

/** Parses, migrates and validates a save (JSON text or an object). Throws SaveError. */
export function parseSave(input: unknown): SaveData {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      throw new SaveError('notJson', 'save is not valid JSON');
    }
  }
  const migrated = migrateSave(raw);
  const parsed = SaveDataSchema.safeParse(migrated);
  if (!parsed.success) throw new SaveError('invalid', `invalid save: ${parsed.error.issues[0]?.path.join('.') ?? ''} ${parsed.error.issues[0]?.message ?? ''}`);
  return parsed.data as SaveData;
}

export interface LoadResult {
  sim: Simulation;
  /** Content that no longer exists and was dropped (items, objects, crops). */
  warnings: string[];
}

/**
 * Builds a simulation from a save: a fresh game from the save's seed (authored maps,
 * system defaults), then the saved global slices and per-map differences on top.
 */
export function loadGame(content: Content, maps: readonly MapSource[], systems: readonly System[], input: unknown): LoadResult {
  const save = parseSave(input);
  const sim = new Simulation({ content, maps, systems, seed: save.seed });
  const warnings = applySave(sim, save);
  return { sim, warnings };
}

/** Applies a parsed save to a freshly created simulation. Returns warnings. */
export function applySave(sim: Simulation, save: SaveData): string[] {
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  const state = slices(sim);

  // Global slices: saved fields over the fresh defaults, in place (systems keep their references).
  for (const [key, saved] of Object.entries(save.global)) {
    const current = state[key];
    if (TRANSIENT_SLICES.has(key) || !isRecord(current)) continue;
    const omit = new Set(OMITTED_FIELDS[key] ?? []);
    for (const [k, v] of Object.entries(saved)) if (!omit.has(k)) current[k] = structuredClone(v);
  }
  sanitizeInventory(sim, warn);
  if (!sim.maps.has(sim.state.player.mapId)) {
    warn(`unknown map ${sim.state.player.mapId}: player moved to ${sim.content.world.homeMap}`);
    sim.state.player.mapId = sim.content.world.homeMap;
  }

  // Generated maps rebuilt by another generator version: their differences no longer fit, drop them.
  const regenerated: string[] = [];
  if (save.worldgen !== undefined && save.worldgen !== GENERATOR_VERSION)
    for (const mapId of sim.content.regions.keys())
      if (save.world[mapId]) {
        warn(`${mapId} was generated anew (world generator ${save.worldgen} → ${GENERATOR_VERSION}); changes there were dropped`);
        delete save.world[mapId];
        regenerated.push(mapId);
        if (sim.state.player.mapId === mapId) {
          // the spot they stood on may now be a tree: wake up at home instead
          const home = sim.maps.get(sim.content.world.homeMap);
          const spawn = home.zones.find((z) => z.type === 'spawn');
          Object.assign(sim.state.player, { mapId: home.id, x: spawn?.x ?? (home.width * home.tileSize) / 2, y: spawn?.y ?? (home.height * home.tileSize) / 2 });
        }
      }

  // Objects: saved ones keep their IDs; untouched authored ones keep the fresh IDs unless taken.
  const savedObjects = new Map<string, WorldObject[]>();
  const takenIds = new Set<number>();
  for (const [mapId, m] of Object.entries(save.world)) {
    if (!sim.maps.has(mapId)) {
      warn(`unknown map ${mapId} dropped`);
      continue;
    }
    const list: WorldObject[] = [];
    for (const c of Object.values(m.chunks))
      for (const o of c.objects ?? []) {
        if (!sim.content.objects.has(o.type)) {
          warn(`unknown object ${o.type} removed`);
          continue;
        }
        if (takenIds.has(o.id)) continue;
        const copy = structuredClone(o) as WorldObject;
        if (Array.isArray(copy.items)) copy.items = sanitizeStacks(sim.content, copy.items, warn);
        list.push(copy);
        takenIds.add(o.id);
      }
    savedObjects.set(mapId, list);
  }
  const world = sim.state.world;
  // Above every ID in use: saved, fresh (authored objects may have been added by an update) and the saved counter.
  let nextId = Number.isInteger(world.nextObjectId) ? world.nextObjectId : 1;
  for (const id of takenIds) nextId = Math.max(nextId, id + 1);
  for (const m of Object.values(world.maps)) for (const o of m.objects) nextId = Math.max(nextId, o.id + 1);
  for (const [mapId, list] of savedObjects) {
    const chunks = Object.values(save.world[mapId]!.chunks);
    const removed = new Set(chunks.flatMap((c) => c.removed ?? []));
    const replaced = new Set(list.map((o) => o.ref).filter((r): r is number => r !== undefined));
    const kept = (world.maps[mapId]?.objects ?? []).filter((o) => o.ref === undefined || (!removed.has(o.ref) && !replaced.has(o.ref)));
    for (const o of kept) if (takenIds.has(o.id)) o.id = nextId++;
    world.maps[mapId] = { objects: [...kept, ...list].sort((a, b) => a.id - b.id) };
  }
  world.nextObjectId = nextId;

  // Per-map layers.
  for (const [mapId, m] of Object.entries(save.world)) {
    if (!sim.maps.has(mapId)) continue;
    const chunks = Object.values(m.chunks);
    for (const layer of MAP_LAYERS) layer.restore(sim, mapId, chunks.flatMap((c) => (c[layer.id] as unknown[] | undefined) ?? []), warn);
  }

  sim.state.pause.length = 0;
  for (const mapId of regenerated) sim.events.emit('mapRegenerated', { mapId });
  sim.events.emit('stateLoaded', {});
  return warnings;
}

function sanitizeStacks(content: Content, slots: unknown[], warn: (m: string) => void): (ItemStack | null)[] {
  return slots.map((s) => {
    if (!isRecord(s) || typeof s.item !== 'string' || typeof s.count !== 'number' || !(s.count > 0)) return null;
    if (!content.items.has(s.item)) {
      warn(`unknown item ${s.item} removed`);
      return null;
    }
    return s as unknown as ItemStack;
  });
}

function sanitizeInventory(sim: Simulation, warn: (m: string) => void): void {
  const inv = sim.state.inventory;
  const size = sim.content.balance.inventory.slots;
  const slots = sanitizeStacks(sim.content, Array.isArray(inv.slots) ? inv.slots : [], warn);
  while (slots.length < size) slots.push(null);
  inv.slots = slots;
  if (!Number.isInteger(inv.selected) || inv.selected < 0 || inv.selected >= sim.content.balance.inventory.hotbarSlots) inv.selected = 0;
}
