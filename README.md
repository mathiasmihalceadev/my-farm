# Beyond the Forest

A 2D pixel-art farming game for the browser, set in an autumn Romanian village.
Built with TypeScript and Phaser.

- What the game is: [docs/GDD.md](docs/GDD.md)
- Development stages: [docs/PLAN.md](docs/PLAN.md)
- Asset rules: [docs/ASSETS.md](docs/ASSETS.md)
- Decisions log: [docs/DECISIONS.md](docs/DECISIONS.md)

## Run locally

```
npm install
npm run dev
```

Other commands: `npm run build` (static site in `dist/`), `npm run test`, `npm run test:e2e`,
`npm run lint`, `npm run typecheck`, `npm run assets` (regenerate placeholder art and the farm map).

Controls: WASD / arrows to walk (hold Shift to run), left click to use the selected item (tools, seeds, placing fences,
gates, chests and paths; with a rod: cast, strike on "!" and hold to reel), right click to interact (house door,
harvest, pick fruit, cart 9:00–17:00, chests, gates, light a campfire or oven to cook) or eat, M for the map, 1–0 / - / = or the mouse wheel for the hotbar, E for the inventory and crafting,
T for the tasks, Esc for the pause menu (settings, quit to title), F3 for the developer menu.
The game starts at the title screen and saves when you sleep (or pass out). The language is Romanian
until changed in the settings; `?lang=en` forces English, `?start=new` skips the title screen and
`?seed=<n>` fixes the random seed of a new game (developer and test aids).
