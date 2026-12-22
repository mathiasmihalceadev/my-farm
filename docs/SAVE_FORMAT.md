# Save format

One save slot, written after sleeping and after passing out (never mid-day). The browser keeps it in
IndexedDB (database `my-farm`, store `saves`, key `slot1`), or in localStorage (`my-farm.save.slot1`)
if IndexedDB fails, or only in memory if both fail. The title screen exports it to a `.json` file and
imports one back. Code: `src/sim/systems/save` (format, migrations) and `src/game/saveStore.ts` (storage).

## Shape

```jsonc
{
  "format": "my-farm-save",       // marker: other JSON files are refused
  "version": 2,                   // bumped with a migration whenever the shape changes
  "seed": 123456,                 // world seed: the game is rebuilt from it before the diff is applied
  "savedAt": "2026-12-18T21:04:00.000Z",  // informative
  "global": {                     // state that is not tied to a place
    "rng":       { "s": 987654321 },
    "time":      { "day": 4, "minute": 360, "tickProgress": 0 },
    "player":    { "mapId": "map.farm", "x": 72, "y": 108, "facing": "down" },
    "inventory": { "slots": [ { "item": "tool.watering-can", "count": 1, "data": { "water": 38 } }, null, ... ],
                   "selected": 0, "nextGroundId": 3 },
    "energy":    { "current": 150, "max": 150, "restedTicks": 0 },
    "economy":   { "money": 1500 },
    "weather":   { "today": "sunny" },
    "tasks":     { "progress": { "task.plant-seeds": 2 }, "done": [] },
    "world":     { "nextObjectId": 120 },
    "farming":   {}, "building": {}
  },
  "world": {                      // per map ID; maps never touched are absent
    "map.farm": {
      "chunks": {                 // key "cx,cy": chunk of 32×32 tiles (tile x / 32, tile y / 32)
        "0,0": {
          "removed": [35, 40],    // Tiled object IDs of authored objects that are gone
          "objects": [            // objects added in play, or authored ones that changed (they keep "ref")
            { "id": 12, "type": "object.stump", "x": 24, "y": 16, "ref": 12 },
            { "id": 118, "type": "object.chest", "x": 120, "y": 64, "items": [ ... ] }
          ],
          "soil":   [ { "x": 12, "y": 9, "wet": false, "idleDays": 0, "crop": { "id": "crop.radish", "age": 2, "harvests": 0 } } ],
          "paths":  [ { "x": 3, "y": 1, "path": "path.wood" } ],
          "ground": [ { "id": 2, "item": "item.stone", "count": 4, "x": 100, "y": 60 } ]
        }
      }
    }
  }
}
```

## Rules

- **Global vs world.** Every state slice is saved in `global` by default, so a new system's state is
  saved without touching the save code. Transient slices (`pause`, `tools`, `shop`, `storage`) and fields
  (debug time speed, movement input, render counters) are left out; per-map data goes to `world`.
- **World = difference from the map.** An authored object that is untouched is not stored. A chunk lists
  what was removed, what was added or changed, and the per-map layers (`soil`, `paths`, `ground`). An entry
  belongs to the chunk of its tile (objects: the tile of their anchor). This works unchanged for v0.2's
  larger farm and for v0.3's chunks generated from the seed: a chunk that was never visited or changed is
  simply absent and is generated again from the seed.
- **Loading** builds a fresh game from `seed` (authored maps, system defaults), copies the global slices over
  the defaults (fields missing from an old save keep their default), applies each map's chunks, then emits
  `stateLoaded` so systems rebuild derived data (collision, occupancy, soil cover, placed paths). Saved
  object IDs are kept; untouched authored objects get fresh IDs (renumbered if they collide).
- **Unknown content** (an item, object, crop or path removed in an update) is dropped with a warning; the
  rest of the save still loads.
- **Versions.** `MIGRATIONS[n]` in `src/sim/systems/save/migrations.ts` turns version n into n+1; they run
  in a chain up to the current version. A save newer than the game is refused. Each old version gets a
  fixture in `tests/fixtures/save-v<n>.json` (`WRITE_SAVE_FIXTURE=1 npx vitest run tests/unit/save.test.ts`
  writes the current one) and a test that loads it.
- **Generated maps.** `worldgen` (top level) is the world generator version. Generated regions are rebuilt
  from `seed` on load; if `worldgen` differs from the running generator, their saved chunks are dropped
  (warning) and a player standing in one wakes up at home. Places and spots are then set up again (what was
  found, repaired or opened stays so: an opened village gate comes back open). Generator 8 (v0.4 stage 4, the
  village) and 9 (stage 6, the old Codru) seed their noise like generator 7, so old worlds keep their forest;
  only the north changed. The `heart` slice (stage 6) is new: saves without it get a fresh one.
- **History.** 1 → 2 (v0.2): the farm map grew from 32×18 to 64×48 tiles with the v0.1 farm placed at
  `FARM_V1_OFFSET` (16,12); the migration moves the player and every entry of `map.farm` by that offset
  and re-chunks them. Authored object IDs of the v0.1 farm did not change, so `removed` lists still apply.
- **Adding per-map state** (animals, machines): add a `MapLayer` to `MAP_LAYERS` in
  `src/sim/systems/save/layers.ts` with `collect` (entries with their tile) and `restore`. Never rename a
  layer ID or a slice field without a migration.

Settings (volumes, fullscreen, language) are not part of the save: they are per browser in localStorage
`my-farm.settings`.
