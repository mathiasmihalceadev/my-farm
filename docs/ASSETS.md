# Asset guide

Any sprite or sound that follows these rules drops into the game with no code change,
whoever makes it: generated from code, drawn by hand, or made with another tool.

## Style

- Palette "Toamnă la țară" (autumn in the countryside): olive grass, golden leaves, warm soil,
  white-washed house with a wooden shingle roof, Romanian village details.
  The full palette is in `public/assets/palette.json`; stay within it, or add colours there first.
- 6 tones per material (darkest to lightest). Light always comes from the top-left.
- Selective outline: dark brown (`#20150d`) on the bottom and right edges, softer on the top and left. Never pure black.
- Cast shadows are drawn by the engine (flat ellipses), not baked into sprites.

## Grid and sizes

- Base grid: 16×16 px. Everything is authored at 1× (no pre-scaled art); the game scales by integers.
- Tiles: 16×16. Tilesets are PNG sheets on a 16 px grid, no spacing, no margin.
- Terrain edges (water, path) are autotiled: one tile per 4-bit mask of the neighbours that are NOT the same terrain (N=1, E=2, S=4, W=8), named `<terrain>-<mask>` in the tileset JSON (for example `water-5`).
- Tilled soil is drawn at run time from the game state with the same scheme: `soil-tilled-<mask>` (dry) and `soil-wet-<mask>` (watered), mask 0–15 of the neighbours that are NOT tilled soil (wet and dry soil count as the same terrain). Missing typed tiles fall back to `soil-tilled`, tinted darker when wet.
- Placed paths are drawn the same way from the game state: `path-straw-<mask>`, `path-wood-<mask>`, `path-stone-<mask>` (mask of neighbours that are NOT the same path type). Missing typed tiles fall back to `path-straw` etc., then to a runtime placeholder image.
- Characters: frames of 16×32. Feet touch the bottom edge of the frame; the sprite's anchor is bottom-centre.
- Objects: width a multiple of 16 where possible (house 96×88, cart 64×56, tree 64×80 ...). Anchor bottom-centre. The collision box is defined in data, not in the image.
- Object sheets: an object with `frames` in `objects.json` is one row of frames of its `size`, left to right:
  - `fence-wattle-auto.png`: 16 frames of 16×32, frame = 4-bit mask of neighbours that ARE fence or gate (N=1, E=2, S=4, W=8).
  - `gate.png`: 4 frames of 16×32: horizontal closed, horizontal open, vertical closed, vertical open (vertical when its fence neighbours are north/south).
  - `chest.png`: 2 frames of 16×16: closed, open.
- Fruit plants: the grown sprite has no fruit; overlays of the same size with only the fruit drawn are named `<sprite>-fruit-1/2/3.png` (1–3 fruits).
- Crops: 16×16 per growth stage, one sheet per crop, stages left to right: 4 frames (0 just planted … 3 ready to harvest), so 64×16.
  `crops.json` maps each crop's days onto the frames (`stageStarts`); the sprite's bottom edge sits on the bottom of its tile.

## Animations

- Character sheet: one row per animation, one column per frame.
  Row order: walk-down, walk-up, walk-right, walk-left (left may be a mirrored right; then omit the row and set `mirrorLeft: true`),
  then tool rows in the same direction order: hoe, axe, pickaxe, water, scythe
  (`hoe-down, hoe-up, hoe-right, axe-down, ..., scythe-right` with `mirrorLeft`). Rows are looked up by name.
  Optional diagonal walk rows `walk-downright` and `walk-upright` (left mirrored), used while walking
  diagonally; new rows are appended at the end so earlier row indices stay.
  People (`sprites/npc/<name>.png` + JSON): rows `idle-down`, `idle-up`, `idle-right`, `walk-down`, `walk-up`,
  `walk-right` (left mirrored), optional `cry`; portraits `ui/portraits/<name>.png`, 48x48 frames neutral, happy, worried.
  Cave floor and rock tiles are drawn in code (`tools/art/make_tileset.py`); the east-west bridges are the
  sheet's bridges turned a quarter turn (`sprites/places/bridge*-ew.png`).
  Wanted next: fishing rows `fish-down`, `fish-up`, `fish-right` (cast, then holding the rod). Until they exist
  the game draws the rod and line in code over the standing frame (`src/game/fishingFx.ts`).
- Walk: 4 frames at about 8 fps. Tool use: 4 frames at about 12 fps; the impact happens on frame 3.
- Each sheet has a sibling JSON with frame size, rows and fps, for example:

```json
{ "frame": [16, 32], "fps": { "walk": 8, "tool": 12 }, "mirrorLeft": true,
  "rows": ["walk-down", "walk-up", "walk-right", "hoe-down", "hoe-up", "hoe-right"] }
```

## Night lights

- Sprites that glow at night (house windows, lanterns) have a second image named `<name>.light.png`
  of the same size: only the glowing pixels, everything else transparent. The engine draws it on top of the night tint.

## Files and names

```
public/assets/
  palette.json
  tilesets/   ground.png, ground.json (Tiled tileset)
  sprites/    farmer.png, farmer.json, house.png, house.light.png, cart.png,
              tree-oak.png, tree-apple.png, rock-small.png, rock-big.png, stump.png (32×32),
              tree-oak-stage-0.png (16×16 seed), tree-oak-stage-1.png (16×32 sapling),
              tree-oak-stage-2.png (32×48 young tree; the grown stage is tree-oak.png),
              tree-apple.png (64×80, no fruit), tree-apple-fruit-1/2/3.png, tree-apple-stage-0.png (16×16),
              tree-apple-stage-1.png (16×32), tree-apple-stage-2.png (32×48),
              bush-blackberry.png (32×32, no berries), bush-blackberry-fruit-1/2/3.png,
              bush-blackberry-stage-0.png (16×16), bush-blackberry-stage-1.png (16×32),
              fence-wattle-auto.png (16 frames 16×32), gate.png (4 frames 16×32), chest.png (2 frames 16×16), ...
  crops/      <crop>.png for every crop in crops.json (80×32: five 16×32 growth stages, bottom-aligned)
  items/      16×16 inventory icons named by content ID: item.wood.png, item.stone.png, item.fiber.png,
              item.tree-seed.png, tool.hoe.png, tool.axe.png, tool.watering-can.png, tool.pickaxe.png,
              tool.scythe.png, food.apple.png, food.blackberry.png,
              seed.radish.png, seed.wheat.png, seed.potato.png, seed.tomato.png,
              crop.radish.png, crop.wheat.png, crop.potato.png, crop.tomato.png, item.hay.png,
              sapling.apple.png, sapling.blackberry.png, place.fence-wattle.png, place.gate.png, place.chest.png,
              place.path-straw.png, place.path-wood.png, place.path-stone.png
  ui/         hud and menu pieces (9-slice frames: 3×3 grid of equal cells); coin.png (12×12 money icon);
              title.png (512×288 title screen background, opaque, drawn at 1:1);
              logo.png (about 256×80, transparent, centred on the title screen at y≈62)
  maps/       farm.json (Tiled JSON)
  audio/      sfx_axe.mp3, sfx_pickaxe.mp3, sfx_water.mp3, sfx_steps_grass.mp3,
              sfx_harvest.mp3, sfx_coins.mp3, sfx_click.mp3, music_farm.mp3,
              sfx_hoe.mp3, sfx_scythe.mp3, sfx_pickup.mp3, sfx_tree_fall.mp3, sfx_eat.mp3, sfx_no_energy.mp3,
              sfx_plant.mp3, sfx_refill.mp3 (watering can filled at the lake),
              sfx_rain.mp3 (seamless loop, played while it rains),
              sfx_place.mp3 (object or path placed), sfx_chest_open.mp3, sfx_chest_close.mp3, sfx_gate.mp3
              (sfx_coins: buy/sell; sfx_pickup: object picked up; sfx_harvest: fruit picked),
              sfx_task.mp3 (a task is completed),
              music_farm.mp3 (seamless loop: title screen, and by day in the game; fades out at night),
              amb_day.mp3 (birds, seamless loop), amb_night.mp3 (crickets, seamless loop): crossfaded
              with the day/night tint; ambience follows the effects volume
```

- File names: lowercase, hyphens, no spaces. Item icons use the content ID.
- Images: PNG, RGBA, no colour profile.
- Missing files never break the game: sprites and icons get a runtime placeholder (1 px magenta marker top-left),
  sounds are skipped, and a missing farmer tool row plays the idle frame with the tool icon swinging.
  The game finds files through a list made at build time, so rebuild (or use `npm run dev`) after adding art.
- The current art is generated by `tools/art/` (Python: `npm run assets`). `npm run assets:placeholders` brings back the old placeholder set.

## Audio

- MP3 (or OGG), 44.1 kHz. Sound effects mono, music stereo.
- Peak at about −1 dBFS, no clipping. Effects start with no silence.
- Music loops cleanly: the last bar leads back into the first.
- Files are found by prefix: `sfx_*` effects, `music_*` music, `amb_*` ambience loops. Loops start after the
  player's first click or key press (browser autoplay rules); levels are set by the game (music ≈45%,
  ambience ≈35% of the settings volume), so master them at full level.

## Animals (v0.2)

- `sprites/animals/<name>.png` + `<name>.json`: character sheets. JSON: `frame` [w, h] (24×24 small animals,
  32×32 large), `mirrorLeft`, `rows` (`idle-down`, `idle-up`, `walk-right`, `eat-right`); 4 frames per row,
  feet on the bottom edge. Every row loops in game. `animals.json` names the sheets per variant (and the
  `bare` sheet of a shorn sheep).
- `items/animal.<name>.png`, `items/place.coop.png`, `items/place.barn.png`: 16×16 icons made by
  `tools/art/gemini/make_animal_icons.py` from the sprites.

## Bees and wildlife (v0.3 stage 6)

- `sprites/bees/hive.png` (16×32, empty and with bees), `hive-full.png` (16×32), `wild-hive.png` (32×48, a hollow
  trunk), `tree-acacia.png` (64×80). Young acacias use the oak's stage sprites.
- `sprites/wild/<name>.png` + `<name>.json`: character sheets like the animals' (`frame`, `mirrorLeft`, `rows`),
  feet on the bottom edge; `wildlife.json` names the row for each pose (idle, walk, run, eat, curl). Flying
  things (`bee`, `firefly` with `firefly.light.png`, `eagle-soar`) have one `fly`/`soar` row; `butterflies` has
  one row per colour (`orange`, `white`, `yellow`).
- `ui/book.png` (160×112, an open book), drawn at twice its size; pages at x 13–75 and 84–146, y 7–93.
- The rainbow is drawn in code; the rainbow's pot uses the old chest's open frame.
- Audio: `music_codru`, `music_cave`, `amb_forest`, `amb_cave`, `sfx_buzz`, `sfx_owl`, `sfx_frog`, `sfx_rustle`
  (`tools/art/make_audio_v03_codru.py`). Which music and ambience a map plays is its `mood` in world.json /
  regions.json.

## Fighting (v0.4 stage 1)

- Farmer rows after `walk-upright`: `sword-*`, `club-*`, `roll-*`, `sling-*` (down, up, right; left is mirrored),
  `hurt` (down, up, right, knocked out) and `swordc-*` (the copper sword, a recolour). Played once over the
  weapon's `seconds`.
- `sprites/enemy/<name>.png` + `.json`: character sheets like the wild animals'. `wasp` (14×14: `fly`, `sting`),
  `viper` (40×20: `idle-*`, `slither-right`, `coil-right`, `strike-*`, `hit`, `dead`); the boar keeps
  `sprites/wild/boar`. `enemies.json` names the row for each mode.
- `sprites/enemy/wasp-nest.png` (16×24) with `-angry` and `-broken`; `sprites/weapons/stone.png` (6×6),
  `arrow.png` (16×5); `sprites/fx/hit.png`, `dust.png` (3 × 16×16), `poison.png` (3 × 8×16).
- `ui/hearts.png` (5 × 12×11: full, half, empty, flash, golden), `ui/status.png` (5 × 12×12: poisoned, blessed,
  slowed, well fed, garlic), `ui/boss-bar.png`, `ui/boss-fill.png` (later stages).
- Imported from Gemini sheets 14–18 by `tools/art/gemini/import_v04_combat.py`; boar icons by
  `tools/art/draw_v04_icons.py`.
- Audio: `sfx_swing`, `sfx_sling`, `sfx_hit`, `sfx_hurt`, `sfx_roll`, `sfx_boar`, `sfx_hiss`, `sfx_enemy_down`,
  `sfx_crunch` (`tools/art/make_audio_v04_combat.py`).

## The story and the zones (v0.4 stage 2)

From Gemini sheets 19–23 (`tools/art/gemini/import_v04_story.py`; the placeholders it replaced came from
`tools/art/make_v04_stage2_placeholders.py`, which now leaves real art alone).

- `sprites/enemy/old-bear` rows: `idle-*`, `walk-*`, `charge-right/down`, `rear-right/down`,
  `swipe-right/down`, `roar-right/down`, `tired-right/down`, `hit-right/down`, `calm`. An enemy's side row
  (`<row>-right`) turns to `<row>-down` / `<row>-up` when the sheet has it and the enemy goes mostly
  up or down.
- Farmer rows `bow-down/up/right`, `sneak-down/up/right` (sneaking is for hunting, stage 3).
- `sprites/swamp/`: `willow-dead`, `alder-black` (64×80), `cattail-clump` (16×32), `tussock`, `duckweed`
  (16×16), `log-rotten` (32×16) in the swamp; `watchtower-drowned` (48×96), `hermit-hut` (64×64),
  boardwalks and stepping stones, tracks, claw marks kept for later stages.
- `sprites/barriers/`: `boulder`, `rubble`, `gate-locked`, `gate-open`, `fence-broken` (later stages);
  `sprites/places/house-abandoned-night`, `cart-overturned`, `bundle`.
- `sprites/journal/`: also `tower`, `belltower`, `cave`, `tracks` for pages to come; `page-ground`, `page-thorn`.
- The swamp water is laid out from the sheet's colours (its textures had rings and mud borders that
  would repeat tile by tile); the mud is the sheet's, darker.

- `sprites/enemy/old-bear.png` + `.json`: 64×48 frames; rows `idle-down`, `idle-up`, `walk-right`,
  `charge-right`, `angry-right`, `rear-right`, `swipe-right`, `tired-right`, `hit`, `calm` (sheet 19).
- `sprites/places/`: `bear-den` (80×64), `house-abandoned` (64×64), `shed-ruin` (48×48), `hollow-tree`
  (32×48), `stone-pile` (32×32), `camp-cold` (32×32) (sheets 19 and 21).
- `sprites/codru/thorn-hedge.png` (16×32, tiles left to right) and `thorn-cut.png` (16×16) (sheet 21).
- `sprites/journal/<sketch>.png`: 56×40 ink sketches for the journal pages (`house`, `stana`, `iele`,
  `bridge`, `map`, `bear`), drawn at screen pixels on the book's paper (sheet 23).
- Item icons: `page.*`, `gear.swamp-boots`, `product.bear-claw`, `product.bear-fur` (sheets 19, 20, 23).
- Ground tiles 175–192: `swamp-<mask>` (property `swamp`) and `mud`, `mud-2` (sheet 20 textures).
- Audio: `sfx_bow`, `sfx_bear`, `sfx_bear_roar`, `sfx_page`, `sfx_search` (`tools/art/make_audio_v04_story.py`).

## Wolves and the spiriduș (v0.4 stage 3)

From Gemini sheets 24 and 25 (`tools/art/gemini/import_v04_people_village.py wolves|hunting|hermit`; the
placeholders came from `tools/art/make_v04_stage3_*.py`, which leave real art alone):

- `sprites/enemy/wolf.png` + `.json`: 32×24 frames, 4 per row, `fps.tool` 8; rows `idle-down`, `idle-up`, `idle-right`,
  `howl-right` (sitting), `trot-right` (circling), `run-right` (fleeing), `crouch-right` (the growl before the leap),
  `leap-right`, `hit`, `dead`, `run-down`, `trot-down` (turned rows when going mostly down).
- `sprites/enemy/wolf-leader.png` + `.json`: the same rows at 40×28; his idle-right, howl, leap and beaten frames are
  his own, the others are the grey wolf's frames recoloured to his dark coat.
- `sprites/enemy/spiridus.png` + `.json`: 16×24 frames; rows `idle-down`, `idle-right`, `sneak-right`, `run-right`,
  `grab-right`, `laugh-right`, `hit` (a shake), `poof` (grey smoke; Gemini's came pink).
- Item icons `product.wolf-pelt`, `product.wolf-fang`, `food.venison`, `food.hare-meat`, `product.deer-hide`,
  `product.hare-pelt`, `product.antlers`, `dish.venison-stew` (the roast on its plate) (sheet 25).
- `sprites/wild/deer` rows `alert-right`, `bound-right`, `hit-right`, `ko-right` (sheet 25) after its v0.3 rows.
- Kept for later (no object yet): `sprites/hunting/hide.png` (32×32), `snare.png` (16×16), `feeding-spot.png` (32×16),
  `tracks-deer.png` (16×16).
- `items/dish.roast-hare.png`: sheet 33 (see below).
- Audio: `sfx_wolf_howl`, `sfx_wolf_growl`, `sfx_spiridus_laugh`, `sfx_poof` (`tools/art/make_audio_v04_enemies.py`).

## People (v0.4 stage 3)

- `sprites/npc/hermit.png` + `.json` (32×32 frames, rows as the forester's: `idle-down`, `idle-up`, `idle-right`,
  `walk-down`, `walk-up`, `walk-right`, then `sit` (by his fire) and `pray`, not used yet) and
  `ui/portraits/hermit.png` (48×48, from his standing figure; the same face for neutral, happy and worried) (sheet 25).
- `sprites/swamp/hermit-hut.png` (64×64, sheet 20) is the hermit's hut (`object.hermit-hut`).
- People at work use their idle rows; chopping and fishing show as wood chips and a splash drawn in code.
  Wanted later: `chop-right/down` and `fish-right/down` rows for the forester and the fisherman.

## The abandoned village (v0.4 stage 4)

From Gemini sheet 26 and its redraws (`import_v04_people_village.py village|houses`; the placeholders came from
`tools/art/make_v04_stage4_village.py`):

- `sprites/village/`: `church` (96×128, the wooden church with its bell tower, `object.church` = `site.belfry`),
  `house-porch`, `house-caved` (64×64), `house-blue-door` (48×64) (front-facing redraws: the guide's ground line
  is cut, a little dirt stays under the walls), `house-mayor` (96×80); `grave-cross-wood`, `grave-cross-stone`
  (16×32), `grave-mound`, `grave-open` (16×16, flat), `cemetery-fence` (16×32, 16 connection frames N1 E2 S4 W8,
  built from one stretch of the sheet's fence), `cemetery-gate` (32×32); `well-sweep` (64×64, the stone ring in the
  middle), `street-lamp` (16×48, unlit, dark glass), `table-laid` (32×24), `hay-cart` (48×40), `dog-house` (24×24).
  Not used yet: `bell` (16×16), `bench-gate` (32×32, a bench by a bit of fence).
- `sprites/places/belfry-lamp.png`, `belfry-lamp-lit.png` + `.light.png` (16×32): the street lamp on a short post.
- Item icons: `tool.lantern` (lit), `gear.lantern-blessed` (lit, golden glow), `item.garlic-braid`; files only:
  `tool.lantern-unlit`, `item.holy-water`, `item.church-key`.
- The seven letters, `item.rag-doll`, `item.towel-embroidered`, `item.flute` come from sheet 33 (see below);
  `page.swamp-key`, `page.village-night`, `page.mayor` are copies of the torn page.
- Existing art used as is: `barriers/gate-locked` and `gate-open` (the village gate), `barriers/fence-broken`,
  `fence-wattle-auto` (the village fence), `places/cart-overturned` (the key in the swamp), `places/bundle`,
  `haystack`, `decor/bench-beech`; journal sketches `tower`, `belltower`, `tracks` for the chapter 3 pages.
- The village street uses the dirt path tiles; the cemetery the dark grass tile. Sheet 26's packed earth and
  overgrown street textures wait in `tools/art/gemini/preview/v04p_village.png` (an autotile set needs 16 tiles;
  the ground tileset has 7 free). No night variants of the village houses (nothing uses them).
- Audio: `music_village` (a slow lament on a reedy flute over a drone, a far bell) and `amb_village_night`
  (wind, a creaking sign, a far bell, a shutter) (`tools/art/make_audio_v04_village.py`); by day the village
  keeps `amb_forest`.
## Creatures of the night (v0.4 stage 4)

From Gemini sheets 27 and 28 (`import_v04_people_village.py night|mayor`; placeholders came from
`tools/art/make_v04_stage4_folklore.py`):

- `sprites/enemy/strigoi.png` + `.json`: 24×32 frames; rows `idle-down`, `idle-up`, `idle-right`, `glide-right`,
  `glide-down`, `attack-right` (arms out: the warning, the grab and the hold), `recoil` (shrinking from light),
  `hit`, `dust` (crumbling at dawn), `attack-down` (arms raised, facing us). Red eyes stamped back after the resample.
- `sprites/enemy/pricolici.png` + `.json`: 48×32 frames; rows `idle-right` (also the crouch before the leap),
  `prowl-right`, `lunge-right`, `hit`, `dead`, `change` (the man turning into the beast, not used yet).
- `sprites/enemy/strigoi-mayor.png` + `.json`: 48×64 frames; rows `idle-down`, `idle-up`, `idle-right`, `glide-right`,
  `glide-down`, `lunge-right`, `lunge-down` (coat spread), `mist`, `call` (bats), `tired` (kneeling), `hit`, `calm`
  (the ghost), `fade`. His sash is the tricolour (blue, yellow, red).
- `sprites/enemy/iele.png` + `.json` (stage 6): 24×32 frames; rows `dance`, `beckon`, `vanish` (pale light).
- `sprites/places/iele-ring.png`, `iele-ring-glow.png` (64×48): the mushroom ring cut out of its grass with a
  dithered oval edge.
- Item icons `tool.lantern`, `gear.lantern-blessed`, `item.garlic-braid` (sheet 26), `item.belltower-key` (sheet 28);
  file only: `item.mayor-chain` (the chain of office).
- `product.bone-dust`, `product.black-pelt`: sheet 33 (see below); `sprites/enemy/bat.png`: sheet 29 (stage 5).
- The HUD uses `ui/status.png` frames 1 (blessed: the troiță's shield) and 4 (garlic); the moon is drawn in code.
- Audio: `sfx_strigoi_hiss`, `sfx_mist`, `sfx_bell`, `music_boss_strigoi` (`tools/art/make_audio_v04_folklore.py`).

## The heart of the Codru (v0.4 stage 6)

Real art from Gemini sheets 31 and 32 (`tools/art/gemini/import_v04_old_forest.py`, sources in
`tools/art/gemini/source/v04_31_*.jpg`, `v04_32_muma_padurii.jpg`; previews `preview/v04h_*.png`):

- `sprites/oldforest/`: `oak-giant`, `beech-giant` (96×128), `dead-giant` (64×112) (one scale for the three:
  a head taller than the Codru's 80×96 old beeches); `mossy-roots` (32×16), `fallen-trunk` (96×32),
  `glow-mushrooms` (16×16) and `glow-mushrooms-big` (32×16) with `.light` layers (in the old forest the glow
  shows by day too), `fern` (16×16), `idol` (16×32); `muma-hut` (96×96, the fix sheet's hut with its dirt strip
  cut, `.light` = the green window); `cauldron` (32×32, `.light` = the fire); `stone-ring` (64×48, the fix sheet:
  one object, one collision box over the ring).
- Ground tiles `oldforest-moss`, `oldforest-moss-2` and `oldforest-leaves` (the path and the glades) at ids
  197–199 of `tilesets/ground.png` (the last free slots, so a branch adding tiles from 193 does not collide).
  They are laid out anew from the sheet's colours (its squares repeat a blob on every tile).
- The band of mist round the old forest is drawn by the game (`src/game/heartView.ts`): a soft puff per tile
  of the band, drifting; no sprite.
- `sprites/people/villagers-mist.png` (64×32, the people coming out of the mist) and `people/grandfather.png`
  + `.json` (32×32, 2 frames, row `idle-down`): the ending.
- `sprites/enemy/muma-padurii.png` + `.json` (48×64, mirrored for the left): `idle-down` (2), `idle-up`,
  `idle-right`, `walk-right` (4), `walk-down` (4), `roots` (4: hands to the ground, roots rising, full,
  sinking; her warning and her attack), `call` (2, arms up, green wisps), `tired` (2, leaning on her staff),
  `hit`. About 45 px tall (the farmer 31).
- `sprites/enemy/muma-giant.png` + `.json` (80×96): `idle` (2), `step` (2), `sweep` (2: the raised arm is the
  warning), `slam` (2), `hit`, `shrink` (3, back into the old woman; the scale eases down to hers). About 92 px
  (the Old Bear 40).
- `sprites/enemy/muma-peace.png` + `.json` (48×64): `kneel` (2, green light from her hands), `leave` (2, walking
  away; the second drawn half see-through on magenta: de-pinked, kept see-through by its alpha).
- `sprites/enemy/muma-root.png` (16×32 × 4: the root rising) and `muma-wisp.png` (8×8 × 2).
- Journal sketches `mist`, `hut`, `people` (inked from the same art); item icons `page.heart-mist`,
  `page.heart-bargain`, `page.muma` (the torn page).

Formerly PLACEHOLDER (all replaced since; `placeholders.json` is gone):

- `sprites/enemy/iele.png` + `.json` (24×32; rows `dance` 4, `beckon` 2, `vanish` 4 fading) and
  `sprites/places/iele-ring.png`, `iele-ring-glow.png` (48×32, flat; the glow is drawn over the ring, above the
  night's tint, while the iele dance): an interim import of sheet 27 with the magenta marker; the art branch's
  import of the same names wins.
- Item icons `item.candle-blessed` and `item.moonstone`: replaced by sheet 33 (see below).

Audio (`tools/art/make_audio_v04_heart.py`): `music_old_forest` (eerie: a deep drone, drifting minor pads, a far
caval), `music_boss_muma` (a stamping 6/8 over low strings) and `music_boss_muma_giant` (the forest giant: faster,
a drum on every beat, a wailing line), `music_ending` (warm: a major tune on the caval over plucked chords),
`sfx_roots`, `sfx_iele`, `sfx_green_light`.
## The deep cave and Vâlva Băilor (v0.4 stage 5)

Real art from Gemini sheets 29 and 30 (`tools/art/gemini/import_v04_deep_cave.py`; sources
`source/v04_29_deep_cave.jpg`, `source/v04_30_valva.jpg`, previews `preview/v04d_*.png`, manifest
`manifests/v04_deep_cave.json`):

- `tilesets/deep-cave.png` + `deep-cave.json`: the deep cave's own tileset (16×16, 8 columns): `deep-floor`,
  `deep-floor-2`, `deep-floor-wet`, `deep-water` and `deep-water@1` (the lake, two frames, `water`), `deep-wall`,
  `deep-wall-face`, `deep-wall-drip` (`collision`), `deep-shore-e/-w/-n/-s` (one painted shore turned four ways),
  `deep-chasm` (`collision`), `deep-bridge` and `deep-bridge-v` (planks, `path`). Floors are the middle of the painted
  squares, sharpened and made seamless, a touch darker than the sheet.
- `sprites/deepcave/`: `crystal-big` (32×32) and `crystal-small` (16×16) with `.light.png` glows, `stalactites` (16×32),
  `column` (16×48), `mine-support` (32×48), `mine-cart` (32×24), `rock-fall` (32×32, the whole tunnel mouth),
  `web-tunnel` and `web-floor` (32×32: only the white threads, keyed off the dark stone they came on), `cocoon`
  (16×24), `web-glob` (8×8, the spit in flight), `valva-lantern` (16×16 + `.light.png`, her lantern on the shore,
  pink glass recoloured warm).
- `sprites/enemy/bat.png` + `.json` (16×16, 6 frames a row): `sleep`, `fly`, `dive`, `hit`, `dead` (replaces the
  stage 4 placeholder; same rows).
- `sprites/enemy/spider.png` + `.json` (32×32 frames: the rearing pose needs the height): `idle-right`, `walk-right`,
  `rear-right`, `lunge-right`, `spit-right`, `hit`, `dead`.
- `sprites/enemy/valva.png` + `.json` (64×64; she stands 56 px, twice the farmer): `idle-down`, `idle-up`, `idle-right`,
  `walk-right`, `walk-down`, `dust-right` (gold dust, its pink cast turned gold), `rocks`, `change` (woman, half
  stone, toad), `tired` (kneeling, lantern recoloured), `hit`, `calm`, `fade`.
- `sprites/enemy/valva-toad.png` + `.json` (64×48): `idle-right`, `hop-right`, `slam-right` (the purple cracks
  recoloured grey-brown), `hit`.
- Item icons: `item.gold-nugget`, `product.stone-heart` (sheet 30 row 9), `product.spider-silk` (the web glob),
  `product.bat-wing` (one wing of a gliding bat); `page.deep-cave`, `page.miners`, `page.valva` (copies of the torn
  page). Journal sketches `valva` and `mine` (ink from the sheets); `page.deep-cave` uses `cave`.
- `object.deep-hole` uses `cave/ladder-down`; the miner's bundle by the rock fall uses `places/bundle`.

`items/item.moonstone.png` and `items/item.rope.png` come from sheet 33 (see below).

Audio (`tools/art/make_audio_v04_deep_cave.py`): `amb_deep_cave` (low rumble, ringing drips, far water), `sfx_bats`,
`sfx_rock_fall`, `sfx_slam`, `sfx_gold_dust`, `music_boss_valva` (a drone, picks knocking in the rock, a
phrygian motif). The deep cave keeps `music_cave`.

## Onboarding (v0.4)
- `ui/intro/intro-1.png` … `intro-4.png` (512×288): the opening story's illustrations (Gemini: the village on the
  night of the disappearance, the empty village at dawn, grandfather leaving for the Codru at dusk, the journal and
  the letter on the farmhouse table), made by `tools/art/gemini/make_intro_v04.py` from
  `tools/art/gemini/source/intro*.jpg` like the title background (centre crop 16:9, light unsharp mask, box resample,
  no palette snap).
- `ui/intro/intro-5.png` (the farmer arriving at the overgrown farm) is still missing: panel 5 shows `ui/title.png`
  through its picture list in `onboarding.json` (`["intro/intro-5", "title"]`); dropping the file in replaces it.
  A panel with no picture file shows its journal sketch on the book's page instead.
- The Guide (H) and the tutorial card use only existing art: item icons, `ui/quest-mark`, `quest-turnin`, `heart`,
  `hearts`, `status`, `coin`, `map-markers`, `boss-bar` and the HUD's own sun, energy bar and wind arrow drawn in code.
## Letters and loose item icons (v0.4, sheet 33)

From Gemini sheet 33 (`tools/art/gemini/source/v04_33_icons.jpg`, `import_v04_icons33.py`; preview
`tools/art/gemini/preview/v04_33_icons.png`, its third row shows existing neighbours for comparison). These were the
last PLACEHOLDERS: `public/assets/placeholders.json` is gone.

- Letters (16×16, one scale for the row, ~14×11 px): `letter.teacher` (red ribbon), `letter.smith` (sooty, black
  seal), `letter.widow` (black bow), `letter.child` (notebook page; its magenta binding holes filled with paper
  shadow, the crayon sun stamped back), `letter.miller` (flour-dusted, string), `letter.shepherd` (rolled),
  `letter.bride` (lace, dried flower).
- Items (16×16, one scale for the row): `item.moonstone` (a little larger, ~11 px, crescent stamped back),
  `item.candle-blessed` (widened 1.5× so the 4 px candle reads; flame stamped yellow), `dish.roast-hare` (Gemini drew
  a roast bird on a plate; kept), `product.bone-dust` (a sack of grey-white dust), `product.black-pelt`,
  `item.rag-doll`, `item.towel-embroidered`, `item.flute`, `item.rope` (the gaps between strands filled with rope
  shadow, else the coil reads as a bone).
- `page.swamp-key`, `page.village-night`, `page.mayor`: byte copies of `page.leaving` (the torn journal page of
  sheet 23), like every other `page.*`.

## Combat tuning (bow-skill)

No new files. The draw uses the farmer's existing `bow-*` / `sling-*` rows: frame 1 held while drawing, frame 2 at
full draw (the sling holds frame 1), frame 3 (sling 2) on letting go (`weapons.json` `draw.pose`). The draw meter,
the aim ring and the shots' shadows are drawn in code (`src/game/drawFx.ts`, the HUD's ink and paper colours); an
arrow stuck in a tree reuses `sprites/weapons/arrow.png`.
