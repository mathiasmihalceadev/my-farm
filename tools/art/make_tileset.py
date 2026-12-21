"""Ground tileset for My Farm (public/assets/tilesets/ground.png + ground.json).

Tiles 0-9 keep the ids the game already uses. Tiles 10-25 are water edges,
26-41 path edges, 42-57 tilled soil, 58-73 wet soil, 74-121 placed paths
(straw, wood, stone), 122-169 water animation frames (water-<m>@1..3), 170-174 cave floor and walls,
175-190 swamp edges and 191-192 mud; edges are chosen by a 4-bit
mask of the neighbours that are NOT the same terrain: N=1, E=2, S=4, W=8.
Water and path are picked by tools/build-farm-map.mjs; soil by the game at runtime.

Usage: python3 tools/art/make_tileset.py

Note: the committed ground.png has Gemini art over some of these tiles (tools/art/gemini/import_*.py).
To add tiles, append them here, then copy only the new tiles into the committed sheet so the imported
ones stay (v0.4 stage 2 did this for the swamp: rows 21-24).
"""
import json, math, os, random
import numpy as np
from PIL import Image
from art_lib import rc, hx, BAYER
import art_lib

# Gemini palette for the ground (sampled from the reference farm image; see tools/art/gemini/)
GEMINI_GROUND = {
    "grass": ["#34491b", "#4f6a29", "#6c812e", "#8c9232", "#a9a23c", "#c6b858"],
    "soil":  ["#3a2414", "#5a3a1e", "#7e5228", "#9a6a34", "#b4813f", "#cc9a52"],
    "wet":   ["#2a1a0e", "#3e2816", "#553820", "#6b4828", "#825a32", "#966c40"],
    "path":  ["#6e5428", "#8b6d39", "#a2843e", "#b49554", "#c6a86a", "#d8bd82"],
    "water": ["#203c58", "#2b5a82", "#3a74a2", "#548eba", "#80aecb", "#c2dbe3"],
    "stone": ["#5a5044", "#766a5a", "#928674", "#ab9f8c", "#c4b8a4", "#ddd3c1"],
    "straw": ["#7d5218", "#a1722b", "#bb8d3c", "#d2a64b", "#e6c060", "#f2d88a"],
    "wood":  ["#4a2e18", "#6a4424", "#8a5c32", "#a87444", "#c08e58", "#d4a870"],
    # swamp (v0.4): murky olive water over mud, and the mud around it
    "swamp": ["#17201a", "#223024", "#2d3d2c", "#3a4c36", "#5f7040", "#8c9c48"],
    "mud":   ["#241a10", "#33261a", "#443222", "#56402a", "#6a5034", "#7e6242"],
}
for _k, _v in GEMINI_GROUND.items():
    art_lib.R[_k] = [hx(c) for c in _v]

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "tilesets")
T, COLS, ROWS = 16, 8, 25

def blank():
    return np.zeros((T, T, 4), dtype=np.uint8)

def put(t, x, y, c, a=255):
    if 0 <= x < T and 0 <= y < T:
        t[y, x, :3] = np.clip(c, 0, 255); t[y, x, 3] = a

def grass(seed, base=2, blades=46, light=0, flowers=0):
    r = random.Random(seed)
    t = blank()
    for y in range(T):
        for x in range(T):
            put(t, x, y, rc("grass", base))
    for _ in range(10):  # soft clusters
        cx, cy = r.randrange(T), r.randrange(T)
        k = r.choice((-1, 1))
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1), (-1, 0)):
            if r.random() < .7:
                put(t, (cx + dx) % T, (cy + dy) % T, rc("grass", base + k))
    for _ in range(blades):
        x, y = r.randrange(T), r.randrange(1, T)
        L = r.choice((2, 2, 3))
        for k in range(L):
            put(t, x, (y - k) % T, rc("grass", base - 1 + (2 + light if k == L - 1 else 0)))
    for _ in range(r.randrange(0, 2)):  # pebble
        x, y = r.randrange(T - 1), r.randrange(T - 1)
        put(t, x, y, rc("stone", 4)); put(t, x + 1, y, rc("stone", 3)); put(t, x, y + 1, rc("stone", 1))
    cols = [(hx("#c8302a"), hx("#7a1a14")), (hx("#f2eee2"), hx("#e0b040")), (hx("#5a7cc8"), hx("#2e4a8a"))]
    for _ in range(flowers):
        x, y = r.randrange(1, T - 2), r.randrange(1, T - 2)
        col, mid = r.choice(cols)
        put(t, x, y + 1, rc("grass", base - 1)); put(t, x, y, col)
        if r.random() < .5: put(t, x + 1, y, mid)
    return t

def shore(seed):
    t = grass(seed, base=2, blades=30)
    r = random.Random(seed)
    for _ in range(2):
        x, y = r.randrange(T - 2), r.randrange(T - 2)
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1), (2, 0)):
            put(t, x + dx, y + dy, rc("soil", 2 if dy else 3))
    for _ in range(2):
        x, y = r.randrange(T - 2), r.randrange(T - 2)
        put(t, x, y, rc("stone", 4)); put(t, x + 1, y, rc("stone", 3)); put(t, x, y + 1, rc("stone", 1)); put(t, x + 1, y + 1, rc("stone", 2))
    return t

def soil_tilled(seed):
    r = random.Random(seed)
    t = blank()
    for y in range(T):
        for x in range(T):
            ri = y % 4
            i = {0: 4, 1: 3, 2: 3, 3: 1}[ri]
            if ri == 0 and (x * 7 + y) % 9 == 0: i = 3
            put(t, x, y, rc("soil", i))
    for _ in range(5):
        x, y = r.randrange(T - 1), r.randrange(T - 1)
        put(t, x, y, rc("soil", 5)); put(t, x + 1, y, rc("soil", 3)); put(t, x, y + 1, rc("soil", 2))
    return t

def edge_dist(x, y, mask, rad=5.0):
    """Distance (px) from pixel centre to the nearest 'other terrain' side; negative = outside (rounded corners)."""
    px, py = x + .5, y + .5
    d = []
    if mask & 1: d.append(py)
    if mask & 2: d.append(T - px)
    if mask & 4: d.append(T - py)
    if mask & 8: d.append(px)
    dist = min(d) if d else 99.0
    for bit_a, bit_b, cx, cy in ((1, 8, 0, 0), (1, 2, T, 0), (4, 8, 0, T), (4, 2, T, T)):
        if mask & bit_a and mask & bit_b:
            ox = cx + (rad if cx == 0 else -rad); oy = cy + (rad if cy == 0 else -rad)
            if (px - ox) * (1 if cx == 0 else -1) < 0 and (py - oy) * (1 if cy == 0 else -1) < 0:
                dist = min(dist, rad - math.hypot(px - ox, py - oy))
    return dist

def water(mask, seed, phase=0):
    """Water with banks. `phase` 0-3 = animation frame: the bank stays put, the open water shimmers
    (dither pattern and ripples drift one step to the right per frame)."""
    r = random.Random(seed)
    under = grass(seed + 100, base=2, blades=24)
    t = blank()
    for y in range(T):
        for x in range(T):
            d = edge_dist(x, y, mask)
            north = (mask & 1) and (y + .5) <= d + .01   # nearest edge is the north bank
            if d < 0:
                t[y, x] = under[y, x]
            elif d < 1.6:
                put(t, x, y, rc("soil", 1 if d > .8 else 2))
            elif d < 2.6:
                put(t, x, y, rc("water", 0) if north else rc("water", 5))
            else:
                if north and d < 5.5: i = 0 if d < 4 else 1
                elif d < 5: i = 4 if (x + y) % 3 else 3
                elif d < 8: i = 3 if (x + 2 * y) % 5 else 2
                else: i = 2 if BAYER[(y + phase) % 4, (x + phase) % 4] > .35 else 1
                put(t, x, y, rc("water", i))
    for _ in range(2):  # ripples in open water, drifting with the phase
        x, y = r.randrange(T - 5), r.randrange(4, T - 3)
        x = (x + phase) % (T - 4)
        if all(edge_dist(x + i, y, mask) > 7 for i in range(4)):
            for i in range(4): put(t, x + i, y, rc("water", 5 if i in (1, 2) else 4))
    # pebbles on the bank
    for _ in range(3):
        x, y = r.randrange(T - 1), r.randrange(T - 1)
        if 0 <= edge_dist(x, y, mask) < 1.6:
            put(t, x, y, rc("stone", 4)); put(t, x + 1, y, rc("stone", 2))
    return t

def mud(seed):
    """Wet dark mud with a few puddle glints and grass blades at random (seamless: no edges)."""
    r = random.Random(seed)
    t = blank()
    for y in range(T):
        for x in range(T):
            v = r.random()
            put(t, x, y, rc("mud", 1 if v < .18 else 3 if v > .86 else 2))
    for _ in range(5):  # darker clods
        x, y = r.randrange(T), r.randrange(T)
        put(t, x, y, rc("mud", 0)); put(t, (x + 1) % T, y, rc("mud", 1))
    for _ in range(3):  # wet glints
        x, y = r.randrange(T), r.randrange(T)
        put(t, x, y, rc("mud", 5))
    for _ in range(4):  # a few blades of grass
        x, y = r.randrange(T), r.randrange(1, T)
        put(t, x, y, rc("grass", 2)); put(t, x, y - 1, rc("grass", 3))
    return t

def swamp(mask, seed):
    """Shallow swamp water: murky olive with duckweed specks; a muddy rim where dry ground is next to it.
    Placeholder until sheet 20 (marked in placeholders.json through the tileset)."""
    r = random.Random(seed)
    under = mud(seed + 100)
    t = blank()
    for y in range(T):
        for x in range(T):
            d = edge_dist(x, y, mask, rad=4.0)
            if d < 0:
                t[y, x] = under[y, x]
            elif d < 1.4:
                put(t, x, y, rc("mud", 1 if d > .7 else 2))
            elif d < 2.4:
                put(t, x, y, rc("swamp", 1))
            else:
                put(t, x, y, rc("swamp", 2 if BAYER[y % 4, x % 4] > .3 else 1))
    for _ in range(3):  # pale sheen on the still water, in short horizontal streaks
        x, y = r.randrange(T - 5), r.randrange(2, T - 2)
        n = r.randrange(3, 6)
        if all(edge_dist(x + i, y, mask, rad=4.0) > 2.5 for i in range(n)):
            for i in range(n): put(t, x + i, y, rc("swamp", 3))
    for _ in range(4):  # duckweed: little clusters of bright green
        x, y = r.randrange(T - 2), r.randrange(T - 1)
        for dx, dy in ((0, 0), (1, 0), (0, 1)):
            if edge_dist(x + dx, y + dy, mask, rad=4.0) > 2.5 and r.random() < .8:
                put(t, x + dx, y + dy, rc("swamp", 5 if (dx + dy) == 0 else 4))
    return t

def path(mask, seed):
    r = random.Random(seed)
    under = grass(seed + 200, base=2, blades=40)
    t = blank()
    jitter = [r.uniform(-1.1, 1.1) for _ in range(T * 4)]
    for y in range(T):
        for x in range(T):
            d = edge_dist(x, y, mask, rad=4) + jitter[(x + 3 * y) % len(jitter)] * .8
            if d < 1.2:
                t[y, x] = under[y, x]
            else:
                i = 2 if d < 2.2 else (3 if d < 4 else 4)
                if (x + 2 * y) % 7 == 0: i -= 1
                put(t, x, y, rc("path", i))
    for _ in range(4):  # pebbles
        x, y = r.randrange(T - 1), r.randrange(T - 1)
        if edge_dist(x, y, mask) > 3:
            put(t, x, y, rc("stone", 4)); put(t, x + 1, y, rc("path", 1))
    # grass tufts leaning into the path edge
    for y in range(T):
        for x in range(T):
            d = edge_dist(x, y, mask, rad=4) + jitter[(x + 3 * y) % len(jitter)] * .8
            if 1.2 <= d < 1.8 and r.random() < .3:
                put(t, x, y, rc("grass", 3))
    return t

def soil(mask, seed, wet=False):
    """Tilled soil with furrows, a dark lip on the bottom/right edges and grass creeping over the top/left."""
    r = random.Random(seed)
    ramp = "wet" if wet else "soil"
    under = grass(seed + 300, base=2, blades=40)
    t = blank()
    for y in range(T):
        for x in range(T):
            d = edge_dist(x, y, mask, rad=3)
            if d < 0:
                t[y, x] = under[y, x]
                continue
            ri = y % 4
            i = {0: 4, 1: 3, 2: 3, 3: 1}[ri]
            if ri == 0 and (x * 7 + y) % 9 == 0: i = 3
            if ri == 3 and (x + y * 5) % 11 == 0: i = 2
            # raised border
            px_, py_ = x + .5, y + .5
            if d < 1.2:
                south = (mask & 4) and (T - py_) <= d + .01
                east = (mask & 2) and (T - px_) <= d + .01
                i = 0 if (south or east) else 2
            put(t, x, y, rc(ramp, i))
    for _ in range(5):  # clods
        x, y = r.randrange(1, T - 2), r.randrange(1, T - 2)
        if edge_dist(x, y, mask) > 2:
            put(t, x, y, rc(ramp, 5 if not wet else 4)); put(t, x + 1, y, rc(ramp, 3)); put(t, x, y + 1, rc(ramp, 2))
    if wet:
        for _ in range(4):
            x, y = r.randrange(2, T - 2), r.randrange(0, T, 4)
            if edge_dist(x, y, mask) > 2: put(t, x, y, rc("water", 3))
    # grass blades over the north and west edges
    for x in range(T):
        if mask & 1 and r.random() < .5:
            put(t, x, 0, rc("grass", 2)); 
            if r.random() < .4: put(t, x, 1, rc("grass", 3))
    for y in range(T):
        if mask & 8 and r.random() < .4:
            put(t, 0, y, rc("grass", 2))
    return t

def placed_path(kind, mask, seed):
    """Player-made paths, drawn like the dirt path: soft, uneven edges with grass leaning in.
    Straw: exactly the map's dirt path (same pixels, so the two join seamlessly).
    Wood: planks set in earth. Stone: cobbles set in earth."""
    if kind == "straw":
        return path(mask, 40 + mask)
    r = random.Random(seed)
    under = grass(seed + 400, base=2, blades=40)
    t = blank()
    jitter = [r.uniform(-1.1, 1.1) for _ in range(T * 4)]
    D = lambda x, y: edge_dist(x, y, mask, rad=4) + jitter[(x + 3 * y) % len(jitter)] * .8
    for y in range(T):
        for x in range(T):
            d = D(x, y)
            if d < 1.2:
                t[y, x] = under[y, x]
                continue
            # packed earth under everything, the same ramp as the dirt path
            i = 2 if d < 2.2 else (3 if d < 4 else 4)
            if (x + 2 * y) % 7 == 0: i -= 1
            c = rc("path", i)
            if kind == "wood" and d >= 2.4:
                row = y // 4
                gap = (x + row * 9) % 15 == 0
                j = 1 if (y % 4 == 3 or gap) else (4 if y % 4 == 0 else 3)
                if (x * 7 + y * 3) % 13 == 0 and j > 1: j -= 1
                c = rc("wood", j)
            elif kind == "stone" and d >= 2.0:
                row = y // 5
                off = 2 if row % 2 else 0
                cx = ((x + off) // 5) * 5 + 2.5 - off
                cy = row * 5 + 2.5
                dx_, dy_ = (x + .5 - cx) / 2.3, (y + .5 - cy) / 2.1
                dd = dx_ * dx_ + dy_ * dy_
                if dd <= 1:
                    lit = -(dx_ * .6 + dy_ * .8)
                    c = rc("stone", 5 if lit > .45 else (4 if lit > 0 else (3 if dd < .7 else 2)))
            put(t, x, y, c)
    for _ in range(3):  # pebbles in the earth
        x, y = r.randrange(T - 1), r.randrange(T - 1)
        if 1.8 <= D(x, y) < 2.6:
            put(t, x, y, rc("stone", 4)); put(t, x + 1, y, rc("path", 1))
    # grass tufts leaning into the edge, as on the dirt path
    for y in range(T):
        for x in range(T):
            if 1.2 <= D(x, y) < 1.8 and r.random() < .3:
                put(t, x, y, rc("grass", 3))
    return t

CAVE = {"floor": ["#3a322a", "#4a4036", "#5a4e42", "#6a5c4e", "#7c6c5a", "#8e7c68"],
        "rock": ["#1a1614", "#26201c", "#342c26", "#463c34", "#5a4e44", "#706252"]}
for _k, _v in CAVE.items():
    art_lib.R["cave-" + _k] = [hx(c) for c in _v]

def cave_floor(seed):
    """Packed earth and stone of the cave floor: dark, with pebbles and cracks."""
    r = random.Random(seed)
    t = blank()
    for y in range(T):
        for x in range(T):
            put(t, x, y, rc("cave-floor", 2))
    for _ in range(14):
        cx, cy = r.randrange(T), r.randrange(T)
        k = r.choice((-1, 1, 1))
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1), (-1, 0), (0, -1)):
            if r.random() < .6:
                put(t, (cx + dx) % T, (cy + dy) % T, rc("cave-floor", 2 + k))
    for _ in range(r.randrange(2, 5)):  # pebbles, lit from the top left
        x, y = r.randrange(T - 1), r.randrange(T - 1)
        put(t, x, y, rc("cave-floor", 5)); put(t, x + 1, y, rc("cave-floor", 4)); put(t, x, y + 1, rc("cave-floor", 1)); put(t, x + 1, y + 1, rc("cave-floor", 0))
    if r.random() < .6:  # a hairline crack
        x, y = r.randrange(2, T - 4), r.randrange(2, T - 3)
        for k in range(r.randrange(3, 6)):
            put(t, x + k, y + (k % 3 == 2), rc("cave-floor", 0))
    return t

def cave_wall(seed):
    """The top of the rock: rough, almost black, a few lighter knobs."""
    r = random.Random(seed)
    t = blank()
    for y in range(T):
        for x in range(T):
            put(t, x, y, rc("cave-rock", 1))
    for _ in range(9):
        cx, cy = r.randrange(T), r.randrange(T)
        for dx, dy in ((0, 0), (1, 0), (0, 1)):
            put(t, (cx + dx) % T, (cy + dy) % T, rc("cave-rock", 2))
        put(t, cx, cy, rc("cave-rock", 3))
        put(t, (cx + 1) % T, (cy + 1) % T, rc("cave-rock", 0))
    return t

def cave_face(seed):
    """The face of a rock wall seen from the south: a dark rim on top, layered stone, shadow at the foot."""
    r = random.Random(seed)
    t = blank()
    for y in range(T):
        band = 4 if y < 3 else 3 if y < 7 else 3 if y < 11 else 2
        for x in range(T):
            put(t, x, y, rc("cave-rock", band))
    for x in range(T):
        put(t, x, 0, rc("cave-rock", 1)); put(t, x, 1, rc("cave-rock", 5 if r.random() < .35 else 4))
        put(t, x, T - 1, rc("cave-rock", 0)); put(t, x, T - 2, rc("cave-rock", 1))
    for y0 in (6, 10):  # strata lines
        for x in range(T):
            if r.random() < .8:
                put(t, x, y0 + (1 if r.random() < .2 else 0), rc("cave-rock", 1))
    for _ in range(5):  # chips catching the light
        x, y = r.randrange(T - 1), r.randrange(3, T - 4)
        put(t, x, y, rc("cave-rock", 5)); put(t, x + 1, y + 1, rc("cave-rock", 1))
    return t

def main():
    tiles = [
        ("grass", grass(1), []),
        ("grass-2", grass(2, blades=54, light=1), []),
        ("grass-flowers", grass(3, flowers=4), []),
        ("grass-dark", grass(4, base=1, blades=60), []),
        ("path-dirt", path(0, 5), [("path", True)]),
        ("water", water(0, 6), [("water", True)]),
        ("shore", shore(7), []),
        ("collision", blank(), [("collision", True)]),
        ("soil-tilled", soil_tilled(8), []),
        ("grass-field", grass(9, base=2, blades=34, light=1), []),
    ]
    for m in range(16):
        tiles.append((f"water-{m}", water(m, 20 + m), [("water", True)]))
    for m in range(16):
        tiles.append((f"path-dirt-{m}", path(m, 40 + m), [("path", True)]))
    for m in range(16):
        tiles.append((f"soil-tilled-{m}", soil(m, 60 + m), []))
    for m in range(16):
        tiles.append((f"soil-wet-{m}", soil(m, 60 + m, wet=True), []))
    for kind in ("straw", "wood", "stone"):
        for m in range(16):
            tiles.append((f"path-{kind}-{m}", placed_path(kind, m, 80 + m), [("path", True)]))
    # water animation: frames 1-3 of every water tile (frame 0 is the tile itself); the game cycles them
    for phase in (1, 2, 3):
        for m in range(16):
            tiles.append((f"water-{m}@{phase}", water(m, 20 + m, phase), [("water", True)]))
    # cave (v0.3 stage 5): floor variants, the top of the rock and its face
    tiles.append(("cave-floor", cave_floor(301), []))
    tiles.append(("cave-floor-2", cave_floor(302), []))
    tiles.append(("cave-floor-3", cave_floor(303), []))
    tiles.append(("cave-wall", cave_wall(304), [("collision", True)]))
    tiles.append(("cave-wall-face", cave_face(305), [("collision", True)]))
    # swamp (v0.4): its edges (the mask of neighbours that are not swamp or stream) and the mud around it
    for m in range(16):
        tiles.append((f"swamp-{m}", swamp(m, 400 + m), [("swamp", True)]))
    tiles.append(("mud", mud(420), []))
    tiles.append(("mud-2", mud(421), []))
    assert len(tiles) <= ROWS * COLS
    sheet = np.zeros((ROWS * T, COLS * T, 4), dtype=np.uint8)
    for i, (_, img, _) in enumerate(tiles):
        r, c = divmod(i, COLS)
        sheet[r * T:(r + 1) * T, c * T:(c + 1) * T] = img
    os.makedirs(ROOT, exist_ok=True)
    Image.fromarray(sheet, "RGBA").save(os.path.join(ROOT, "ground.png"))
    meta = {
        "type": "tileset", "version": "1.10", "tiledversion": "1.11.0", "name": "ground",
        "image": "ground.png", "imagewidth": COLS * T, "imageheight": ROWS * T,
        "tilewidth": T, "tileheight": T, "margin": 0, "spacing": 0,
        "columns": COLS, "tilecount": COLS * ROWS,
        "tiles": [{"id": i, "type": name, "properties": [{"name": k, "type": "bool", "value": v} for k, v in props]}
                  for i, (name, _, props) in enumerate(tiles)],
    }
    json.dump(meta, open(os.path.join(ROOT, "ground.json"), "w"), indent=2)
    # item icons for the placeable paths: an isolated tile (mask 15) with a dark rim
    items = os.path.join(ROOT, "..", "items")
    os.makedirs(items, exist_ok=True)
    for kind in ("straw", "wood", "stone"):
        t = next(img for name, img, _ in tiles if name == f"path-{kind}-15").copy()
        t[:, :, 3] = np.where(t[:, :, 3] > 0, 255, 0)
        icon = blank()
        icon[1:15, 1:15] = t[1:15, 1:15]
        grassy = np.abs(icon[:, :, 1].astype(int) - icon[:, :, 0].astype(int)) > 25
        icon[grassy & (icon[:, :, 1] > icon[:, :, 0])] = 0
        m = icon[:, :, 3] > 0
        pm = np.pad(m, 1)
        edge = (pm[2:, 1:-1] | pm[:-2, 1:-1] | pm[1:-1, 2:] | pm[1:-1, :-2]) & ~m
        icon[edge, :3] = hx("#20150d"); icon[edge, 3] = 255
        Image.fromarray(icon, "RGBA").save(os.path.join(items, f"place.path-{kind}.png"))
    print("tiles:", len(tiles))

if __name__ == "__main__":
    main()
