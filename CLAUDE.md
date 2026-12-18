# My Farm — instructions for agents

My Farm is a 2D top-down farming game (in the spirit of Stardew Valley) that runs in the browser.
v0.1 is deliberately small, but the game will grow for years. Build every system as a foundation, not a prototype.

Read before working:
- `docs/GDD.md` — what the game is and every v0.1 feature decision.
- `docs/PLAN.md` — the stages, what each one delivers and how it is accepted.
- `docs/ASSETS.md` — the contract every sprite and sound must follow.

## Stack

- TypeScript (strict), Vite, Phaser 3 (latest 3.x, pinned exactly in package.json).
- Vitest for unit tests, Playwright for browser tests.
- Content validated with Zod.
- Node 20+.

## Commands

```
npm install
npm run dev         # local dev server
npm run build       # production build into dist/
npm run test        # unit tests (vitest)
npm run test:e2e    # browser tests (playwright, headless)
npm run lint        # eslint
npm run typecheck   # tsc --noEmit
```

A stage is done only when `typecheck`, `lint`, `test` and `test:e2e` all pass.

## Layout

```
src/
  sim/          pure game logic. NEVER imports Phaser or touches the DOM.
    core/       state, command bus, event bus, seeded RNG, fixed-step clock
    systems/    time, weather, map, player, farming, inventory, crafting,
                economy, energy, tasks, save  (one folder per system)
  content/      game data as JSON + Zod schemas (items, crops, tools, recipes,
                obstacles, shop, tasks, balance)
  game/         Phaser: scenes (Boot, World, UI), rendering, input, audio
  i18n/         ro.json, en.json
public/assets/  sprites, tilesets, maps, audio (see docs/ASSETS.md)
tests/
  unit/         vitest, mostly against src/sim
  e2e/          playwright
tools/          scripts (asset generation, map building)
```

## Architecture rules (non-negotiable)

1. **Simulation is separate from presentation.** `src/sim` holds the whole game state and rules. Phaser scenes read state and send commands; they never mutate state directly.
2. **Commands in, events out.** Every player action is a command (`{type: "water", tile: {x, y}}`) validated by the simulation. Results are events (`itemGained`, `cropGrew`, ...) that UI, audio and tasks subscribe to. This model is what multiplayer will use later.
3. **Content is data.** Items, crops, tools, recipes, prices, obstacles and tasks live in `src/content/*.json`, validated by Zod at boot. Every entry has a stable ID (`crop.radish`, `tool.axe`). Never key anything on display names.
4. **Systems are modules** with a small public interface. A new system (animals, fishing) must be addable without editing the others.
5. **Deterministic time.** One central clock advances the simulation in fixed steps. All randomness goes through the seeded RNG, whose state is saved with the game.
6. **Many maps from day one.** v0.1 has one map, but the map system supports any number (farm, house interior, town later), each with layers: ground, objects, collision, zones. Maps use the Tiled JSON format.
7. **Versioned saves.** The save file has a version number and migrations. Old saves must load after every update.
8. **No hard-coded text.** Every displayed string goes through i18n keys (ro + en).
9. **Balance in data.** Day length, energy, prices, growth times live in `src/content/balance.json` and other content files.
10. **Tests are required.** Each system in `src/sim` has unit tests. Each stage adds a Playwright test of its main flow.
11. **Debug tools.** A developer menu (F3) to skip time, add items, speed up time, and show the grid and collisions.

## Working style

- Do not spawn subagents unless the owner explicitly asks for them; by default one session does the work, to save usage.
- Keep changes small and focused. Commit often with clear messages.
- Work on a branch per stage (`stage-1`, `stage-2`, ...). The stage is merged to `main` after the owner approves the playable build.
- Before adding a dependency, check it is maintained and needed. Prefer the platform.
- Assets come from `public/assets` following `docs/ASSETS.md`. If an asset is missing, use a clearly marked placeholder of the right size; never block on art.
- Keep tool output short: run tests with a concise reporter, don't dump large files.
- When a decision is not covered by the GDD, choose the option that keeps the game easy to extend, write it in `docs/DECISIONS.md` (date, decision, why), and move on.
