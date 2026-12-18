# My Farm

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

Controls: WASD / arrows to walk, left click to use the selected item (tools, seeds, placing fences,
gates, chests and paths), right click to interact (house door, harvest, pick fruit, cart 9:00–17:00,
chests, gates) or eat, 1–0 / - / = or the mouse wheel for the hotbar, E for the inventory and crafting,
F3 for the developer menu. Add `?lang=en` to the URL for English.
