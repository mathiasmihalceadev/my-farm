# Development plan — v0.1

Five stages. Each stage ends with a playable browser build that the owner tests and approves before the next one starts.
One development agent works on one stage at a time, to keep usage low.

Definition of done for every stage:
- `npm run typecheck`, `lint`, `test`, `test:e2e` pass.
- New systems have unit tests; the stage's main flow has a Playwright test.
- `npm run build` produces a self-contained `dist/` that runs from a static host.
- New text is in `src/i18n/ro.json` and `en.json`.
- `docs/DECISIONS.md` lists any decision taken that the GDD did not cover.

---

## Stage 1 — World, movement, time

Goal: the farmer walks around the farm; the clock runs; day turns to night; sleeping starts a new day.

Setup
- Vite + TypeScript (strict) + Phaser 3 project, ESLint, Vitest, Playwright, the folder layout from CLAUDE.md.
- GitHub Actions workflow running typecheck, lint, unit and e2e tests on push.

Simulation (`src/sim`)
- Core: game state, command bus, event bus, seeded RNG (serializable), fixed-step clock.
- Time: day from 6:00 to 2:00; 10 game minutes per tick; tick length from `balance.json` (default 7 real seconds, so a day lasts about 14 minutes). Day counter and weekday. Calendar built to accept 4 seasons of 28 days later (no seasons in v0.1).
- Pausing: the clock stops while any menu is open (command `pause` / `resume`).
- Sleep: command `sleep` (from the house door) ends the day, starts the next one at 6:00, restores energy, emits `dayStarted`.
- Pass-out at 2:00: next day starts at home, the player loses 10% of money (max 1000) and starts with reduced energy (values in `balance.json`).
- Map: load a Tiled JSON map with layers `ground`, `objects`, `collision`, `zones`. Map size 32×18 tiles of 16 px. Support several maps in the registry even though there is one.
- Player: position in pixels, 8-direction movement, facing direction, axis-separated collision against the collision layer, speed bonus on path tiles (+25%, from `balance.json`).
- Targeting: the target tile is the tile under the mouse if it is one of the 8 tiles around the player; otherwise the tile in front of the player. Space acts on the tile in front.

Presentation (`src/game`)
- Scenes: Boot (load + validate content), World (map, player), UI (HUD overlay).
- Fixed 512×288 game resolution, integer scaling (×2, ×3, ...) to fit the window, letterboxed, pixel-perfect (no smoothing).
- Rendering of map layers; y-sorted objects (player behind/in front of trees and the house).
- Player sprite with walk animation in 4 directions (8-direction movement uses the nearest of the 4 facings).
- Target tile highlight.
- HUD: clock, day and weekday, energy bar (full for now).
- Day/night: tint that darkens from about 18:00, full night about 21:00, dawn at 6:00; house windows lit at night if the asset provides a light layer.
- House door interaction → sleep confirmation dialog → fade → new day.
- Debug menu (F3): +1 hour, next day, time speed ×1/×5/×20, toggle grid and collision overlay.

Map
- `tools/` script or hand-edited Tiled JSON for the farm: house top-left, lake bottom-right, cart top-right, field area in the middle, wild areas (trees, rocks, grass) covering most of the map. Obstacles in stage 1 are only colliders; clearing comes in stage 2.

Tests
- Unit: clock ticks, day rollover, pause, sleep, pass-out penalty, collision (walls, corners, sliding), path speed bonus, targeting rule.
- E2E: page loads, player moves with keys, F3 next day changes the day counter.

---

## Stage 2 — Clearing, tools, energy, inventory

- Inventory system: 36 slots (12 hotbar + 24 backpack), stacks up to 99, tools do not stack, drag and drop, shift-click, trash can, full-inventory items drop on the ground and can be picked up.
- Hotbar selection: keys 1–0, -, =, and mouse wheel. Inventory opens with E.
- Tools: hoe, axe, watering can (start), pickaxe and scythe (bought in stage 4, available via debug now). Using a tool costs energy (`balance.json`).
- Energy: visible bar; at zero the player walks slowly and cannot use tools. Eating (right-click on food) restores energy.
- Obstacles as data: tree (10 hits, leaves a stump), stump (5), twig, stone, weed, tall grass. Drops per GDD: wood, stone, fiber, tree seed (chance).
- Regrowth: each night, weeds, stones and twigs may appear on free tiles (not on paths, tilled soil or under objects).
- Trees from seeds: 4 stages, about 12 days, no watering.
- Feedback: tool animations, hit shake, particles, drop pop-up, sounds.
- Tests: inventory rules, obstacle hits and drops, energy limits, regrowth placement rules.

## Stage 3 — Farming and weather

- Hoe tills grass into soil; untouched tilled soil reverts after a few days.
- Planting seeds; watering can (40 uses, refill at the lake); wet soil dries overnight.
- Growth on day change only if watered; unwatered crops pause, never die.
- Harvest with right-click; single-harvest crops disappear; regrowing crops go back a stage; wheat also gives hay.
- Crops v0.1: radish, wheat, potato, tomato (values in GDD / content).
- Weather: sunny or rain decided at day start (~20% rain); rain waters all crops; rain visual and sound.
- Tests: full crop lifecycle, watering rules, rain, reversion of tilled soil.

## Stage 4 — Shop, money, fruit trees, building

- Cart shop: open 9:00–17:00, fixed prices, unlimited stock; sell from inventory with instant payment; buy seeds, saplings, pickaxe, scythe. Start money 500.
- Fruit trees and bushes: some placed on the map, others from saplings; trees need one free tile around; fruit every few days up to 3; axe can cut them (10 hits for a grown tree, gives wood).
- Crafting tab in the inventory: all recipes known from the start.
- Placement preview (green/red) and pick-up with pickaxe or axe (chest only when empty).
- Paths (straw from hay, wood, stone): speed bonus, block weeds, cannot be tilled.
- Wattle fence and gate (gate opens/closes with right-click), chest with 36 slots.
- Tests: buying/selling, opening hours, placement rules, chest storage, fruit cycle.

## Stage 5 — Saving, tasks, menus, polish

- Save on sleep, one slot, in IndexedDB; export/import save as a file. Versioned with migrations (add a test that loads a v1 fixture).
- Design the save format for what comes next (see the GDD roadmap): world state is stored per map id, and per map as a diff against the map's generated/authored content (removed objects, placed objects, tiles changed), grouped by chunk (e.g. 32×32 tiles), so v0.2's larger farm with a following camera and v0.3's chunked, seed-generated world need no rewrite. Global state (time, inventory, money, energy, tasks, RNG) stays separate from world state.
- Tasks: data-driven list of small optional goals with money rewards (see GDD).
- Pause menu (Esc): continue, settings, quit. Settings: music and effects volume, fullscreen, language.
- Full ro/en translation pass.
- Audio integration: all sound effects, ambient night sounds, farm theme in a loop.
- Polish pass from the owner's feedback.


# Development plan — v0.2 "Living farm"

Each step is merged to `main` after the owner approves its playable build. Every step keeps
`typecheck`, `lint`, `test` and `test:e2e` green and adds a Playwright test of its main flow.

## Step 1 — Bigger farm, camera follows the farmer
- Farm map 64×48 tiles (`tools/build-farm-map.mjs`). The v0.1 farm sits unchanged at (16,12) with the
  same object IDs; around it: forest edge, wild land with its own character per side (west woods and rocks,
  north meadow with flowers, east birches, south woods), a clear pasture south of the farmyard for animals,
  and two trails out of the farm (east road, north trail) marked by `exit` zones for v0.3.
- New wild objects: beech, pine, birch (chopped like the oak), round bush, four flowers (walk-through,
  cut for fiber).
- Camera follows the farmer, bounded by the map; small maps are centred. Night and rain cover the whole view.
- Save version 2: migration 1 → 2 moves everything on `map.farm` by the offset. v0.1 saves load in place.
- Accepted when: walking moves the camera, it stops at the edges, a v0.1 save loads with crops, fences and
  the farmer where they were.

## Step 2 — New crops
Carrot, cabbage, pumpkin, corn, onion, garlic, pepper, beans, strawberry, eggplant, sunflower, with the
5-stage sprites (`crops5/`), seeds at the cart, prices and growth times in data.

## Step 3 — Animals
Chickens, ducks, cows, goats, sheep, pigs. Coop and barn built on the pasture, animals bought at the cart,
fed with hay, daily products (eggs, milk, wool, truffles), animal state saved per map.

## Step 4 — Decorations
Lanterns that light at night, arches, benches, pots and more, crafted and placed like fences.

## Status (2026-12-19)
All four steps are built, tested (unit + Playwright) and on the branches `v0.2-camera` → `v0.2-crops` →
`v0.2-animals` → `v0.2-decor` (each builds on the previous one), waiting for the owner's approval to merge
into `main`. The v0.3 plan ("Explorare") is in the owner's Claude doc "My Farm – plan v0.3: Explorare".


# Development plan — v0.3 "Exploration: the Codru"

The full plan (features, six stages, decisions) is the owner's doc "My Farm – plan v0.3: Explorare".

## Stage 1 — World in chunks (done on `v0.3-world`)
- Generated region `map.codru` (12×12 chunks, beech-oak forest, stream, lake, trail) from the world seed, in a Web Worker.
- Travel: the farm's north trail ↔ the Codru's south edge (`world.json` links).
- Chunk-streamed rendering (ground, objects), debug overlays limited to the screen.
- Saves: Codru changes saved as chunk diffs, rebuilt from the seed; generator version recorded.
- Accepted when: unit tests for determinism, chunk independence, < 8 ms per chunk, travel, save/load; browser tests walking farm → Codru → farm smoothly and continuing a save with a tree cut in the Codru.

## Asset pass (done on `v0.3-world`)
- All 21 Gemini sheets for v0.3 cleaned and imported by `tools/art/gemini/import_v03_*.py` (nature, characters,
  animals, places, items), with manifests and a review page (`tools/art/gemini/build_review.py`).

## Stage 2 — The Codru (done on `v0.3-stage2`)
- Zones from the generator: deep forest, rocky ground, thickets, the water's edge; zone-specific trees
  (old beeches, willows, hornbeams, dead trees) and plants (ferns, leaf piles, boulders, nettles, brambles,
  clay, river stones, wild blueberry, raspberry and hazel bushes that fruit).
- Forage that comes back every morning in its zones (porcini, chanterelles, the poisonous death cap,
  acorns, St John's wort, chamomile, wild garlic and worms in the morning, feathers); right click to pick.
- Nettles sting (energy), brambles block and are cut with the scythe or axe (berries, fiber).
- Map with fog (M): the Codru clears as you walk; saved.
- Accepted when: unit tests for zones, daily forage, picking, morning finds, poison, nettles, fog and its
  save, wild bushes fruiting; a browser test picking a find, getting stung and opening and closing the map.

## Stage 3 — Fishing and cooking (done on `v0.3-stage3`)
- Fishing rod (cart, 250) and good rod (1800, wider bar, quicker bites); bait (worms) used automatically.
- Cast with left click towards water (up to 3 tiles) or Space ahead; wait for the "!", strike in time; the
  mini-game: hold to lift the green bar and keep the fish inside until the catch fills.
- Fish by water, hour and weather: farm pond and Codru lake (crucian carp, bream, perch, carp, pike in rain
  or lake mornings), stream (chub, trout, barbel in the evening or rain, grayling on sunny mornings), catfish
  at night in the lake, the legendary Old Catfish (rain, night, bait, once). Junk: old boots, algae.
- Biggest catch of each fish remembered (saved) for the encyclopedia.
- Campfire (8 stone, 6 wood) and clay oven (15 clay, 20 stone, 5 river stones): right click lights them
  (until morning) and opens their recipes; raw fish give a little energy, dishes much more.
- Accepted when: unit tests for casting, reach, bites, the mini-game catch and escape, junk, bait,
  determinism, save, the fish tables, water kinds on the farm and in the Codru, cooking stations, tag inputs
  and lit fires going out; a browser test catching a fish in the farm pond and grilling it at a campfire.

## Stage 4 — People and quests (done on `v0.3-stage4`)
- Six people in the Codru with their own places and days: Vasile the forester (by the trail, Mon-Sat), Granny
  Floarea the herb woman (a clearing, Mon/Wed/Fri/Sat), Toma the fisherman (the lake shore, every day), Ilie the
  shepherd (rocky hill, Tue/Thu/Sat/Sun), Haralambie the travelling merchant (stall by the trail, Fri-Sun), and
  Ionuț, the lost grandson, who appears only for his quest (and Albița the goat for hers).
- Right click to talk: portrait with moods, name and friendship hearts, typed lines, answers; time pauses.
- Ten quests: worms for a rod, a pike (fish in brine recipe), the Old Catfish; beech wood and brambles for the
  forester; herbs (herbal tea) then the lost child for the herb woman; the runaway goat and hay for the shepherd;
  the merchant's parcel to the forester (sarmale). "!" and "?" over heads and on the map; journal under the tasks (T).
- The merchant's shop: the good rod, truffles, strawberry seeds, saplings, clay, bait.
- Accepted when: unit tests for places, hours, strolling, talking, friendship, each kind of quest, the merchant's
  shop, saves and locked recipes; a browser test taking the fisherman's quest and handing in the worms.

## Stage 5 — Special places, treasures, the cave, better tools (done on `v0.3-stage5`)
- Places set up in the Codru from the seed: two wayside crosses (blessing, then fast travel home for a quarter of
  the energy), the abandoned sheepfold (journal, map piece), the ruined mill (repaired: grinds wheat into flour),
  the broken bridge over the stream (repaired: a crossing; the forester's new quest), the cave entrance, the
  ancient oak (figurine, old key), the mushroom ring (night gifts), the hunting watchtower (clears the map's fog),
  the abandoned camp (sleep out, no save).
- The cave: a drawn map, dark with the farmer's own light, copper, iron, coal, quartz crystals and rocks that come
  back each night, a furnace, and a hidden room behind a crack with the old chest (opened with the oak's key).
- Treasure: four map pieces make the treasure map; it marks a dig spot (dig with a hoe). Relic collection.
- Furnace (copper and iron bars), copper and iron tools (more tiles, more hits, less energy), beech planks,
  stone fence and gate, iron lantern, beech table, chair, bench and shelf; flour, bread and raspberry pie.
- Accepted when: unit tests for every place, the cave, the treasure, the relics, the tool tiers and the furnace;
  a browser test with a blessing, a bridge repair and a trip into the cave.

## Stage 6 — Bees and finishing touches (on `v0.3-stage6`)
- Bees: hives (8 beech planks, 4 fiber), the wild swarm caught in a swarm box (crafted or from the merchant) is
  the first colony; honey every 3 days, acacia, sunflower or wildflower by what grows around; beeswax makes
  candles; honey is high-energy food and goes into honey pie (oven). Acacia saplings from the merchant.
- Daily surprises in the Codru: a storm-fallen tree across the trail (lots of wood), a wild hive (honeycomb, or
  the swarm with a box), the rainbow's pot of coins after rain (one day only); the travelling merchant from stage 4.
- Wild animals: deer, foxes, hares, squirrels, hedgehogs in the evening, boars, frogs by the water, owls at night;
  they run off when you come close and sometimes leave a feather or a hazelnut. Butterflies by day, fireflies at
  night, an eagle's shadow, bees about hives.
- Encyclopedia (B): mushrooms, plants, fish (biggest catch) and animals seen, with a reward per full category.
- Eight new tasks for the Codru in the T panel.
- Morning fog (thicker by the water), a darker forest, the Codru's own music and ambience, the cave's own music.
- Passing out far from home loses half of the day's finds. Hunting stays in v0.4.
- Accepted when: unit tests for hives and honey, wild hives, surprises, wildlife, the encyclopedia and passing
  out; a browser test catching a swarm, filling a hive with honey and opening the encyclopedia.

# v0.4 — A reason to leave home

Plan: the Claude Doc "My Farm – plan v0.4". People vanished in one night; each region's boss frees its people
and the last boss frees everyone, grandfather included. Six stages.

## Stage 1 — Life and fighting (on `v0.4-stage1`)
- Hearts (half-hearts, 5 to start, up to 10) separate from energy; food heals; poison; fainting ends the day.
- Weapons: wooden club (6 wood), copper and iron swords (furnace), sling with stones; combo on swords, a roll
  (Space) with a short invulnerability.
- Enemies in the Codru: boar (charges, evenings), viper (strikes and poisons, rocky clearings), wasps from nests
  (break the nest for wasp paper). Drops: meat, tusks, viper skin, venom; roast boar at the campfire.
- Hearts HUD, poison icon, hit effects, sounds; bestiary in the encyclopedia.
- Accepted when: unit tests for health, weapons, enemies, spawning and nests; a browser test crafting a club,
  killing a boar, rolling and taking a hit.

## Stage 2 — The story and the zones (on `v0.4-stage2`)
- Grandfather's journal (J): pages found in the world go into it; chapters 1 and 2 have six pages.
- The swamp across the east bank (world generator 6): only swamp boots wade through it.
- Barriers: the thorn ring round the ancient oak (copper sickle). The bridge stays south of the swamp.
- The hunter's house (boots and a page), the bear's den beyond the swamp.
- A searchable spot in each 32×32 square of the Codru (houses, sheds, hollow trees, stones, cold camps).
- The first boss, the Old Bear: charges and swipes, tires after each series, calms down when beaten
  (bow, arrows, its claw, the next page); fainting in the arena means a retry, nothing lost.
- Accepted when: unit tests for the journal, the swamp and boots, the thorn ring, spots and the bear;
  a browser test reading the journal, finding a page, crossing the swamp and calming the bear.


## Stage 3 — Living people and hunting (on `v0.4-stage3`)
- Routines: people walk between stops by the hour (the forester's trail and chopping, the fisherman at the lake,
  the shepherd with his sheep) and meet at the camp fire in the evening.
- Weekly requests with deadlines (15 in data), accepted and handed in through the conversation, listed in the
  Requests panel (T) with the days left; a missed deadline costs friendship.
- Friendship perks at heart thresholds (items, recipes, money, the merchant's discounts).
- The hermit in his hut beyond the swamp: tales of grandfather, a hint for the missing page, two quests.
- Hunting: sneaking (C), a daily wind with a HUD vane, game noticing the farmer by gait, wind and night;
  the bow brings down hares and deer (meat, hides, pelts, antlers); venison stew and roast hare; a hunted
  place rests for days and the forester minds overhunting.
- Wolves: a pack of 3–4 with a leader at night in the deep forest; they circle, lunge one at a time and flee
  when the leader falls (pelts, fangs). The spiriduș steals a stack and gives it back with a bonus when caught.
- Art for the wolves, the spiriduș, the hermit, the deer's hit/fall rows and the new icons is placeholder until
  Gemini sheets 24 and 25.
- Accepted when: unit tests for routines, requests, perks, hunting and wolves; a browser test accepting and
  handing in a request and hunting a hare with the bow.

## Stage 4 — The abandoned village (on `v0.4-stage4`)
- The village north of the Codru (generator 8, old worlds keep their forest): a wattle fence with one gate locked
  until the key from the swamp turns in it, a bending street with nine houses to search (seven letters of the
  vanished people, kept in the journal for v0.5), the mayor's house, the wooden church with its bell tower
  (`site.belfry`) and a fenced cemetery; its own music and night sounds.
- Chapter 3 (`chapter.village`): the swamp key page, the night of the disappearance, the Mayor's page.
- Light is a rule of the simulation (`lightAt`): daylight, lamps and fires, and the farmer's lantern. The troiță
  blesses the lantern and shields the farmer until morning; garlic keeps strigoi off for some hours.
- Strigoi walk the village and cemetery at night, grab and hold the farmer, shun light and burn in blessed light,
  and crumble at dawn. Moon phases (8 days); the pricolici hunts the deep Codru at full moon and flees blessed light.
- The Mayor Strigoi in the churchyard at night: hurt only in light, four lamps lit one at a time with candles,
  which he snuffs; mist, a lunge, bats; kneels spent after each series; at peace he leaves the belfry key and
  the last page of the chapter.
- Art for the village, the strigoi, the pricolici, the bat, the Mayor and the new icons is placeholder until
  Gemini sheets 26–28.
- Accepted when: unit tests for the village, light, strigoi, moon, the pricolici and the Mayor; a browser test
  that blesses the lantern, opens the gate at night, enters the village and lays the Mayor to rest.

## Stage 6 — Inima Codrului, the heart of the Codru (on `v0.4-stage6`)
- The old Codru (world generator 9, old worlds keep their forest): an oval of ancient forest in the north-west,
  west of the village, ringed by a band of mist. Giant oaks, beeches and a lightning-split giant, mossy roots,
  fallen trunks, ferns, glowing mushrooms (lights, by day too), a leafy path from the carved idol outside the
  mist (`page.heart-mist`) past the iele's clearing and Muma Pădurii's hut (the iron sword, `page.heart-bargain`)
  to the ring of standing stones, her arena. Its own music, shade and mist.
- The mist turns back whoever walks into it without the moonstone (`item.moonstone`, stage 5's reward).
- A troiță blesses a candle (one at a time). The iele dance round their ring at night and beckon; stepping into
  it catches the farmer in their dance (no control, energy draining) until he breaks free or the night ends.
  With the blessed candle they cannot touch him: standing in their ring passes their trial, and their blessing
  gives one heart more for good.
- Muma Pădurii (chapter 5, `chapter.heart`): roots burst where marks warned (a line through the farmer or a
  ring round him); below two thirds she calls wolves and a spiriduș; below a third she grows into a forest giant
  (warned sweeps and slams, its own music); she leans on her staff after each series. Calmed, she kneels, a
  green light rises, and she walks off into the trees; `page.muma`.
- The ending: the camera goes to the stones, the people of the village come out of the mist, grandfather is
  seen far off and goes on; five lines of text over film bars and its own music. Seen once (saved), free play
  goes on with a notice that v0.4's story is complete.
- F3: Old Codru, The iele, Muma Pădurii, Ending.
- Balance with a simulated player (`tests/unit/bossBot.ts`): dodging on warnings with a 0.3 s reaction and
  30 % of warnings missed, striking when tired. Old Bear (copper sword, 5 hearts; its health raised from 40 to
  60): won in 25 s, 4 half-hearts lost; Mayor Strigoi (copper sword, lantern, 5 hearts): won in 52 s, 6 lost;
  Muma Pădurii (iron sword, 6 hearts): won in 90 s, 6 lost. A player who never steps aside faints in all three
  (17, 11 and 11 times in 2.5–4 minutes).
- Accepted when: unit tests for the old forest, the mist, the iele, Muma Pădurii's phases, the ending and saves;
  the balance test; a browser test through the mist, the iele's blessing, Muma Pădurii and the ending, saving
  and reloading three times.

## v0.4 complete
With stage 6 the story of v0.4 is told from the first page to the people coming home: the bear, the Mayor, the
Vâlva (stage 5) and Muma Pădurii are at peace, the vanished villagers are free, and grandfather's trail leads on
to the next land (v0.5: the village comes alive again; the last boss of the game frees grandfather).
## Stage 5 — The deep cave (on `v0.4-stage5`)
- Chapter 4 (`chapter.deep-cave`): the miner's bundle by a rock fall in the cave (`page.deep-cave`), the miners'
  cart in the deep (`page.miners`), Vâlva's page (`page.valva`: the old heart of the Codru, Muma Pădurii, and the
  moonstone that shows the way through the mist).
- In the cave a rock fall chokes a tunnel in the west hall: only the iron pickaxe breaks it; behind it a hole with
  a ladder leads down to `map.cave-deep` (64×64, its own tileset): an old mine gallery with supports, the hub, the
  spider tunnels, the bat roost with its crystals and columns, a chasm crossed on planks, the miners' chamber and
  the underground lake.
- Pitch dark: the deep cave is black outside light (the farmer's lantern, the crystals, her lantern); without a light
  of his own the farmer feels his way at half pace, and a notice says so when he comes down.
- Bats: flocks of 3–6 hang asleep in their roost (also in the cave's crystal chamber) and all wake when the farmer
  comes near (half as near sneaking) or one is hit; they fly with a wobble, and the lantern's light scatters them
  for a moment. Wings drop for remedies. The Mayor still calls his bats, flying at once.
- Spiders: in their tunnels and den; they lunge, and spit a web that slows the farmer; strong light (the blessed
  lantern, crystals) makes them back off. Webs on the floor slow; a web across a tunnel blocks it until cut with a
  sword or scythe (silk) or burned with a lantern (right click). Silk makes rope.
- The boss Vâlva Băilor on the lake shore: gold dust that blinds (the light shrinks), rocks brought down from the
  ceiling (their shadows warn), sinking into the lake when tired and rising on its shore (a blow lands in full);
  at half strength she becomes a huge stone toad that hops and slams; tired, she kneels as a woman again. Calmed,
  she lets the miners go and fades: the moonstone (`item.moonstone`), five gold nuggets, the chapter's last page,
  her stone heart.
- Accepted when: unit tests for bats, webs, spiders, the rock fall, the darkness, the lake arena, Vâlva's phases and
  saves (`tests/unit/deep-cave.test.ts`); a browser test that breaks the rock fall, goes down and calms Vâlva
  (`tests/e2e/v04-deep-cave.spec.ts`).

## Onboarding (on `v0.4-tutorial`)
- A new game opens with a short storybook (five panels: the night the villages emptied, the empty village at dawn,
  grandfather leaving for the Codru, his letter and journal on the table, the arrival at the farm), full-screen
  illustrations with the words on a paper band (panel 5 uses the title picture until its own arrives); click/Space to
  turn, Esc to skip. Then grandfather's letter opens in the journal and a first-day card points at the tasks (T)
  and the weeds, and at the journal (J) and the Guide (H).
- First-use tutorials on a small card at the top: fishing (rod near water: cast, strike, reel, a tip), hunting (bow
  in the Codru: sneak, wind and shooting, the kill, a tip), combat (an enemy notices the farmer or a melee weapon in
  hand: strike, roll, the warning, a tip). Steps tick on real events; "Skip" ends one; "Tips" on/off and "Replay
  tutorials" in Settings. Old saves never see the opening, and are not taught what they already did.
- The Guide (H, or the pause menu): tasks and requests, the map and places, the screen, the journal and encyclopedia,
  controls; data in `onboarding.json`.
- The journal shows one chapter's pages at a time, so five chapters fit.
- Accepted when: unit tests for the intro, every tutorial's trigger, steps, completion, skipping, the setting, reset,
  saves and old saves (`tests/unit/onboarding.test.ts`); a browser test of the story, the first tip, the fishing
  tutorial and the Guide (`tests/e2e/v04-onboarding.spec.ts`); every other browser test starts with `?intro=0`.

## Combat tuning (on `bow-skill`)
- The bow and sling are drawn and let go (`weapons.json` `draw`): hold the button to draw, let go to shoot; a
  release before `min` (bow 0.15 s, sling 0.1 s) is called off and uses nothing. Power grows to full at `full`
  (0.9 s / 0.55 s) and sets damage (bow 1–3, sling 0.5–1.5), range (70–220 / 60–150 px) and speed. The aim cone
  narrows from 14° to 1.5° (sling 12° to 2.5°) standing still, widens by 10° (8°) walking and again once the arm
  shakes past 2.2 s (1.6 s): the sweet spot is between full and shake. While drawing the farmer walks at a sneak,
  cannot run or roll; a hit or putting the weapon away spoils the shot. A plain `attack` (tests, a pad) shoots a
  quick weak shot from the widest cone. Arrows stop in trees, rocks and walls and fall spent past their range; half
  of them (stones 60 %) can be picked up again. `recipe.arrows` gives 3 (was 5).
- The view: the farmer's bow rows hold the draw / full-draw frame, then the release frame; a 14×4 meter under his
  feet (straw while drawing, green when ready, flickering red when shaking); a one-pixel ring at the pointer as wide
  as the cone there (red past the shot's reach); a pixel of shadow under shots; an arrow stuck in a tree for 1.4 s.
- Creatures fight back (`enemies.json`, `wildlife.json`): wolves dash aside from a bow drawn on them (`evade`) and
  come on in a zigzag, and a pack closes in at once when one is shot (`pack.shotRush`); a boar shot while not
  charging turns and charges at once, faster and farther (`enrage`), and its hide lets 0.4 of a shot through
  (`arrowResist`, rounded up, at least 1); arrows pass through a strigoi out of the light (`arrowLight`, the lantern
  counts); roe deer flee in a zigzag; hares bolt at the twang of a shot within 7 tiles. Bosses keep their numbers.
- Accepted when: unit tests for power, cancelling, the cone, the quick shot, arrows in trees, the creatures and
  saves (`tests/unit/bow.test.ts`); the hunting browser test draws and lets go (`tests/e2e/v04-people.spec.ts`).

## Touch play and the home-screen app (on `mobile`)

The game plays on a phone held sideways, by touch, and installs on an iPhone's home screen.

- **Screen:** the canvas zooms in whole device pixels and fills a phone's height; upright, a notice asks to turn the phone.
- **Controls:** a stick, Action, Talk, Roll and Sneak, and the menu keys as buttons along the top edges (see DECISIONS). The bow draws by holding Action and aims by dragging the thumb. Taps on the world still work as clicks.
- **Texts:** hints, tutorials and the Guide name the buttons instead of keys when playing by touch.
- **Settings:** "On-screen controls": Auto (touch screens), On, Off.
- **Home-screen app:** `npm run build:pwa` builds `dist/` with a manifest, icons (`pwa/`, made by `tools/pwa/make_icons.py`) and an offline service worker. How to host it privately and install it: `docs/MOBILE.md`.

**Accepted when:** `tests/e2e/v05-mobile.spec.ts` passes (an emulated iPhone: full-height sharp canvas, the stick walks and runs, Action tills, the bow draws and aims by drag, menus open and close, sneak toggles, the rotate notice), the desktop shows no controls, and the full suite passes.
