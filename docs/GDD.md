# Beyond the Forest — Game Design Document v0.1 (snapshot)

The living version is the Claude Doc "Joc de fermă – Game Design Document v0.1". This file is the copy agents work from; keep it in sync when decisions change.

## Vision

A 2D top-down farming game where one farmer clears and builds a farm on a single screen.
v0.1: no town, no NPCs, no interiors. The game will grow towards Stardew Valley's depth, so every v0.1 system is a foundation.
Theme: autumn in a Romanian village (white-washed house with a porch, wattle fences, haystacks, field flowers).

## World

- v0.1: one fixed screen of 32×18 tiles of 16 px (512×288), integer-scaled. From v0.2 the farm is 64×48 tiles and the camera follows the farmer (the screen stays 512×288).
- House (top-left): enter the door to sleep. The interior is not shown in v0.1.
- Lake (bottom-right): unlimited water for the watering can; not walkable.
- Cart (top-right): the shop.
- Wild areas: trees, stones, twigs, weeds and tall grass cover most of the farm at the start.
- A few fruit trees and bushes exist from the start.
- Map edges: dense forest and rocks; later they become exits to other areas.

## Player and controls

| Action | Control |
| --- | --- |
| Move | WASD or arrows, 8 directions; hold Shift to run (×1.3, 1 energy every 2 s of running, not while exhausted) |
| Talk (v0.3) | Right click on a person: Enter or click to read on and answer, Esc to leave; quests in the journal (T) |
| Fish (v0.3) | With a rod: left click towards water (or Space) to cast, again to reel in; click when "!" shows; hold to lift the bar in the mini-game |
| Use selected item | Left click on one of the 8 tiles around the player |
| Act on the tile in front (fallback) | Space |
| Interact (harvest, eat, open, enter house, cart) | Right click |
| Select hotbar slot | 1–0, -, =, mouse wheel |
| Inventory | E |
| Pause | Esc |
| Debug menu | F3 |

- Collisions with obstacles, water, fences, house, cart.
- About 25% faster on paths.
- Energy: max 150. Tool use costs energy; at 0 the player walks slowly and cannot use tools. Fruit and most crops restore energy; resting (not using tools) brings it back slowly; sleep restores it fully.
- No health, no hunger in v0.1.

## Time and weather

- A day runs 6:00–2:00, about 14 real minutes: 10 game minutes every ~7 real seconds.
- Time stops in menus, inventory, shop and pause.
- Light dims from about 18:00, full night about 21:00.
- Sleep any time by entering the house: next day at 6:00, full energy, autosave.
- Pass out at 2:00: wake at home, lose 10% of money (max 1000), start with reduced energy.
- Days are numbered with a weekday. No seasons in v0.1, but the calendar supports 4 seasons of 28 days.
- Weather: sunny or rain, decided at day start (~20% rain). Rain waters all crops.

## Clearing and materials

| Obstacle | Tool | Hits | Drops |
| --- | --- | --- | --- |
| Grown tree | Axe | 10 | 10 wood, sometimes a tree seed; leaves a stump |
| Stump | Axe | 5 | 2 wood |
| Twig | Axe | 1 | 1 wood |
| Stone | Pickaxe | 1 | 1–2 stone |
| Weed | Scythe or any tool | 1 | sometimes 1 fiber |
| Tall grass | Scythe | 1 | 1 fiber |

- Fiber: used in fences and gates. Hay: comes from harvesting wheat (1 per wheat), used for straw paths; animal feed from v0.4.
- Regrowth: each night weeds, stones and twigs may appear on free tiles (not on paths, tilled soil or under objects).
- Trees from seeds: 4 stages (seed, sapling, young, grown) in about 12 days, no watering.
- No big obstacles (boulders, large stumps) in v0.1.

## Farming

1. Hoe turns free grass into tilled soil (not on paths, obstacles, water).
2. Plant the selected seed on tilled soil.
3. Watering can waters one tile per use, holds 40 uses, refills at the lake. Wet soil dries overnight.
4. On day change, each watered crop advances one day. Unwatered crops pause; they never die.
5. Harvest with right click. Single-harvest crops disappear; regrowing crops go back a stage. Wheat also gives 1 hay.
6. Tilled soil with no seed reverts to grass after a few days.

No crop quality, fertilizer or crows in v0.1.

## Fruit trees and bushes

- Some on the map from the start; more from saplings bought at the cart.
- A tree sapling needs one free tile around it; bushes can go anywhere free.
- No watering. Tree bears fruit in ~14 days, bush in ~7.
- A grown tree makes one fruit every few days, up to 3. Pick with right click.
- Fruit can be eaten (energy) or sold.
- The axe cuts fruit trees and bushes (grown tree: 10 hits, gives wood), to move a misplaced one.

## Building and crafting

- Crafting tab in the inventory, all recipes known from the start.
- Placement preview on the grid (green ok, red not), click to place.
- Pick placed objects back up by hitting them with the pickaxe or axe; a chest only when empty.
- Paths: faster walking, no weeds, cannot be tilled. Types: straw, wood, stone.
- Fences block movement and never break. Gates open/close with right click.
- Chest: 36 slots.

## Cart (shop)

- Open daily 9:00–17:00; closed sign outside hours. Right click to open.
- Fixed prices, unlimited stock.
- Sell crops, fruit and materials (materials at low prices); money is paid instantly.
- Buy seeds, saplings, pickaxe, scythe.
- Start money: 500 coins ("coins" is a placeholder name).

## Inventory

- 36 slots: 12 in the always-visible hotbar, 24 in the backpack (E).
- Stacks of 99; tools do not stack.
- Drag and drop; shift-click moves between inventory and chest.
- Trash can deletes items permanently.
- Full inventory: new items drop on the ground and can be picked up later.
- Bigger backpack: later version.

## Tasks, saving, menus, language

- No tutorial. A short list of optional tasks with small money rewards: clear 10 weeds, plant your first 5 seeds, harvest your first crop, sell 500 coins of goods, place 10 fence pieces, build a chest. Tasks are data-driven so they can become NPC quests later.
- Autosave on sleep, one slot. Quitting without sleeping loses the current day.
- Saved in the browser (IndexedDB) with export/import to a file as a backup.
- Pause menu (Esc): continue, settings, quit. Settings: music and effects volume, fullscreen, language.
- Languages: Romanian and English from the first version.

## Starting content (values are starting points, tuned after playtests)

Tools

| Tool | Use | Energy per use | Source | Price |
| --- | --- | --- | --- | --- |
| Hoe | Till soil | 2 | Start | – |
| Axe | Trees, stumps, twigs | 2 | Start | – |
| Watering can (40 uses) | Water one tile; refill at the lake | 2 | Start | – |
| Pickaxe | Stones; pick up placed objects | 2 | Cart | 500 |
| Scythe | Tall grass and weeds | 0 | Cart | 300 |

Crops

| Crop | Days to harvest | Regrows | Seed price | Sell price | Energy when eaten |
| --- | --- | --- | --- | --- | --- |
| Radish | 4 | No | 20 | 35 | +15 |
| Wheat | 4 | No | 10 | 25 | not edible; gives 1 hay |
| Potato | 6 | No | 50 | 80 | +20 |
| Tomato | 11 | Every 4 days | 50 | 60 | +15 |

Fruit trees and bushes

| Plant | Days to fruit | New fruit | Sapling price | Fruit sell price | Fruit energy |
| --- | --- | --- | --- | --- | --- |
| Apple tree | 14 | Every 3 days | 400 | 50 | +30 |
| Blackberry bush | 7 | Every 2 days | 200 | 20 | +15 |

Materials

| Material | Source | Used in | Sell price |
| --- | --- | --- | --- |
| Wood | Trees, stumps, twigs, cut fruit trees | Fences, gates, paths, chest | 2 |
| Stone | Stones | Stone paths | 2 |
| Fiber | Tall grass, weeds | Fences, gates | 1 |
| Hay | Wheat harvest | Straw paths; animal feed from v0.4 | 1 |
| Tree seed | Cut trees (sometimes) | Planting trees | 5 |

Recipes

| Object | Materials | Effect |
| --- | --- | --- |
| Wattle fence | 2 wood + 1 fiber | Blocks movement |
| Gate | 5 wood + 2 fiber | Opens and closes |
| Straw path | 1 hay | Faster walking |
| Wood path | 1 wood | Faster walking |
| Stone path | 1 stone | Faster walking |
| Chest | 50 wood | 36 storage slots |

## Roadmap after v0.1

1. v0.2 — Living farm: the camera follows the farmer on a farm larger than the screen; more vegetables; animals to care for and raise (chickens, cows, sheep, pigs and a few more) with shelters, hay as feed and animal products; more decorations (flowers, arches, lanterns, small details).
2. v0.3 — Exploration: the farm is the spawn point; the world around it is made of chunks generated from the seed; biomes and resources to gather.
3. v0.4 — Combat: player health, weapons, enemies (possibly from Romanian folklore), loot, difficulty that grows with distance from the farm.
4. Later, to be ordered: seasons, crop quality, fertilizer, house interior and upgrades, tool upgrades, fishing, cooking, a village with NPCs, more save slots, controller, desktop build for Steam, multiplayer.
