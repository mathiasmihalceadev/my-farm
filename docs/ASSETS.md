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
- Characters: frames of 16×32. Feet touch the bottom edge of the frame; the sprite's anchor is bottom-centre.
- Objects: width a multiple of 16 where possible (house 96×88, cart 64×56, tree 48×64 ...). Anchor bottom-centre. The collision box is defined in data, not in the image.
- Crops: 16×16 per growth stage, one sheet per crop, stages left to right.

## Animations

- Character sheet: one row per animation, one column per frame.
  Row order: walk-down, walk-up, walk-right, walk-left (left may be a mirrored right; then omit the row and set `mirrorLeft: true`),
  then tool rows in the same direction order: hoe, axe, pickaxe, water, scythe.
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
              tree-oak.png, tree-apple.png, rock-small.png, rock-big.png, ...
  crops/      radish.png, wheat.png, potato.png, tomato.png
  items/      16×16 inventory icons: item.wood.png, tool.axe.png, crop.radish.png (named by content ID)
  ui/         hud and menu pieces (9-slice frames: 3×3 grid of equal cells)
  maps/       farm.json (Tiled JSON)
  audio/      sfx_axe.mp3, sfx_pickaxe.mp3, sfx_water.mp3, sfx_steps_grass.mp3,
              sfx_harvest.mp3, sfx_coins.mp3, sfx_click.mp3, music_farm.mp3
```

- File names: lowercase, hyphens, no spaces. Item icons use the content ID.
- Images: PNG, RGBA, no colour profile.

## Audio

- MP3 (or OGG), 44.1 kHz. Sound effects mono, music stereo.
- Peak at about −1 dBFS, no clipping. Effects start with no silence.
- Music loops cleanly: the last bar leads back into the first.
