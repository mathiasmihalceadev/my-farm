# Decisions

Decisions not covered by the GDD, newest first.

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-18 | Browser game in TypeScript + Phaser 3, packaged for desktop later (Tauri or Electron) | Agents work entirely in code; best test tooling; web build can be shipped to Steam later |
| 2026-12-18 | Art and sound generated from code, following docs/ASSETS.md | No external tools or costs; any asset that follows the contract can replace them |
| 2026-12-18 | Character frames 16×32, anchor bottom-centre; shadows drawn by the engine | Room for detail and taller characters later; consistent shadows |
