"""Export the detailed art as game assets following my-farm/docs/ASSETS.md."""
import json, os
import numpy as np
from PIL import Image
import art_lib as art2
from art_lib import Sprite, hx, rc, R

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets")
FC = dict(art2.FARMER_COLORS, h="#4a2e1a")

FRONT = art2.FARMER
BACK = FRONT[:7] + [
    "...OHHHHHHHHO...",
    "...OHhHHHHhHO...",
    "...OHHhHHhHHO...",
    "....OHHHHHHO....",
    "....OSSSSSSO....",
    "....OOSSSSOO....",
    "..OOWWVVVVWWOO..",
    ".OWWVVVVVVVVWWO.",
    "OWWvVVuVVuVVvWWO",
    "OrWvVVVVVVVVvWrO",
    "OsrvVVVVVVVVvrsO",
    "OSOVVVBBBBVVVOSO",
] + FRONT[19:]
SIDE_TOP = FRONT[:7] + [
    "....OHHHHHHO....",
    "....OHHHsllO....",
    "....OHHssEsO....",
    "....OHHsssbO....",
    "....OHSssmO.....",
    ".....OOSSOO.....",
    "....OOWWWWOO....",
    "....OVWWwWrO....",
    "....OVuWwWrO....",
    "....OVuWwrrO....",
    "....OVuWswsO....",
    "....OVuBBsSO....",
]
SIDE_LEGS_A = [
    ".....OqppPO.....",
    ".....OqppPO.....",
    ".....OqppPO.....",
    ".....OqpPPO.....",
    ".....OqpPPO.....",
    ".....OppPPO.....",
    ".....OkkKkO.....",
    ".....OkkkkkO....",
    ".....OOOOOOO....",
]
SIDE_LEGS_B = [
    ".....OqppPO.....",
    "....OqppPPO.....",
    "....OqpOOppO....",
    "...OqpO..OpPO...",
    "...OqpO..OpPO...",
    "...OppO..OpPO...",
    "..OkkKO..OkkKO..",
    "..OkkkO..OkkkkO.",
    "..OOOOO..OOOOOO.",
]

def check(g, name):
    for i, r in enumerate(g):
        assert len(r) == 16, (name, i, r, len(r))

def lift(rows, side):
    g = [list(r) for r in rows]
    cols = range(3, 9) if side == "L" else range(8, 14)
    for y in range(20, 28):
        for x in cols:
            g[y][x] = rows[y + 1][x] if y + 1 < 28 else "."
    for x in cols:
        if rows[26][x] in "kK": g[26][x] = "O"
    return ["".join(r) for r in g]

def bob(rows):
    return ["." * 16] + list(rows[:19]) + list(rows[20:])

def frames_front(base):
    return [base, bob(lift(base, "R")), base, bob(lift(base, "L"))]

def frames_side():
    a = SIDE_TOP + SIDE_LEGS_A
    b = bob(SIDE_TOP + SIDE_LEGS_B)
    return [a, b, a, b]

def grid_img(g, w=16, h=32):
    out = np.zeros((h, w, 4), dtype=np.uint8)
    oy = h - len(g)
    for y, row in enumerate(g):
        for x, ch in enumerate(row):
            if ch != ".":
                out[oy + y, x, :3] = hx(FC[ch]); out[oy + y, x, 3] = 255
    return out

def sprite_rgba(s, W, H):
    """bottom-centre a Sprite inside a W×H canvas."""
    out = np.zeros((H, W, 4), dtype=np.uint8)
    ox, oy = (W - s.w) // 2, H - s.h
    for y in range(s.h):
        for x in range(s.w):
            if s.a[y, x]:
                out[oy + y, ox + x, :3] = np.clip(s.c[y, x], 0, 255); out[oy + y, ox + x, 3] = 255
    return out, ox, oy

def bush():
    s = art2.leafy([(16, 14, 9), (9, 19, 7), (23, 19, 7), (16, 21, 8), (12, 11, 6), (21, 11, 6)], w=32, h=30, seed=17)
    r = __import__("random").Random(5)
    for _ in range(14):  # blackberries
        x, y = r.randrange(5, 26), r.randrange(6, 24)
        if s.a[y, x] and s.a[y + 1, x + 1]:
            s.c[y, x] = hx("#5a3a6a"); s.c[y, x + 1] = hx("#2e1a3a"); s.c[y + 1, x] = hx("#2e1a3a"); s.c[y + 1, x + 1] = hx("#1e1028")
    return s.outline()

def save(arr, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(arr, "RGBA").save(path)

if __name__ == "__main__":
    for g, n in [(FRONT, "front"), (BACK, "back")] + [(r, "side") for r in [SIDE_TOP + SIDE_LEGS_A, SIDE_TOP + SIDE_LEGS_B]]:
        check(g, n)
    # farmer sheet
    rows = [frames_front(FRONT), frames_front(BACK), frames_side()]
    sheet = np.zeros((32 * len(rows), 16 * 4, 4), dtype=np.uint8)
    for r, fr in enumerate(rows):
        for c, g in enumerate(fr):
            sheet[r * 32:(r + 1) * 32, c * 16:(c + 1) * 16] = grid_img(g)
    save(sheet, f"{OUT}/sprites/farmer.png")
    json.dump({"frame": [16, 32], "fps": {"walk": 8, "tool": 12}, "mirrorLeft": True,
               "rows": ["walk-down", "walk-up", "walk-right"]},
              open(f"{OUT}/sprites/farmer.json", "w"), indent=2)

    # house + night light layer
    art2.GLASS.clear()
    house = art2.house_sprite()
    arr, ox, oy = sprite_rgba(house, 96, 88)
    save(arr, f"{OUT}/sprites/house.png")
    light = np.zeros_like(arr)
    for (x, y, hi) in art2.GLASS:
        light[oy + y, ox + x, :3] = hx("#ffe39a") if hi else hx("#f6c25a"); light[oy + y, ox + x, 3] = 255
    save(light, f"{OUT}/sprites/house.light.png")

    objs = {
        "cart": (art2.cart_sprite(), 64, 56),
        "tree-oak": (art2.tree_sprite(9), 64, 80),
        "tree-apple": (art2.tree_sprite(5, apples=True), 64, 80),
        "rock-small": (art2.rock_sprite(11), 16, 16),
        "rock-big": (art2.rock_sprite(4, True), 32, 32),
        "haystack": (art2.haystack(), 32, 48),
        "weed": (art2.weed(), 16, 16),
        "grass-tall": (art2.tall_grass(3), 16, 32),
        "bush-blackberry": (bush(), 32, 32),
        "twig": (art2.twig(), 16, 16),
        "fence-wattle": (art2.wattle_fence("mid"), 16, 32),
        "fence-wattle-start": (art2.wattle_fence("start"), 16, 32),
        "fence-wattle-end": (art2.wattle_fence("end"), 16, 32),
        "reeds": (art2.reeds(2), 16, 32),
        "smoke": (art2.smoke_sprite(), 16, 32),
    }
    for name, (s, w, h) in objs.items():
        save(sprite_rgba(s, w, h)[0], f"{OUT}/sprites/{name}.png")

    # crops: one sheet per crop, stages left to right (seedling, growing, grown)
    def small(s):
        return sprite_rgba(s, 16, 16)[0]
    seed = small(art2.crop_seedling())
    for name, grown in (("radish", art2.crop_radish()), ("wheat", art2.crop_wheat()),
                        ("potato", art2.crop_potato()), ("tomato", art2.crop_tomato())):
        g = small(grown)
        mid = np.zeros_like(g)  # mid stage: grown plant shrunk to 75%, bottom aligned
        im = Image.fromarray(g, "RGBA").resize((12, 12), Image.NEAREST)
        mid[4:16, 2:14] = np.array(im)
        sheet = np.concatenate([seed, mid, g], axis=1)
        save(sheet, f"{OUT}/crops/{name}.png")

    json.dump({k: [("#%02x%02x%02x" % tuple(int(v) for v in c)) for c in ramp] for k, ramp in R.items()} | {"outline": "#20150d"},
              open(f"{OUT}/palette.json", "w"), indent=2)
    print("ok")
