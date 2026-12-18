"""Stage 2 art: farmer tool animations, item icons, stump, tree growth stages."""
import json, math, os, random
import numpy as np
from PIL import Image
import art_lib as art2
from art_lib import Sprite, hx, rc, height_caps, shade_field
import make_sprites as MA

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets")
OUTLINE = hx("#20150d")

def save(arr, rel):
    p = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    Image.fromarray(arr.astype(np.uint8), "RGBA").save(p)

def rgba(w, h):
    return np.zeros((h, w, 4), dtype=np.uint8)

def px(a, x, y, c):
    x, y = int(round(x)), int(round(y))
    if 0 <= x < a.shape[1] and 0 <= y < a.shape[0]:
        a[y, x, :3] = np.clip(c, 0, 255); a[y, x, 3] = 255

def line(a, x0, y0, x1, y1, cols):
    n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
    for i in range(n):
        t = i / max(1, n - 1)
        px(a, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, cols[i % len(cols)])

HANDLE = [rc("wood", 4), rc("wood", 3)]
METAL = [hx("#4a4e58"), hx("#7a808c"), hx("#aeb4bc"), hx("#dfe3e6")]
CAN = [hx("#2c4866"), hx("#3c6288"), hx("#5480a8"), hx("#a0c2dc")]
SKIN = hx("#e3ad80")

def tool_head(a, kind, hx_, hy_, tx, ty):
    """Draw the tool head at the tip (tx,ty); handle direction from hand (hx_,hy_)."""
    dx, dy = tx - hx_, ty - hy_
    L = math.hypot(dx, dy) or 1
    ux, uy = dx / L, dy / L          # along handle
    nx, ny = -uy, ux                 # perpendicular
    if kind == "hoe":
        for k in range(0, 5):
            px(a, tx + nx * k, ty + ny * k, METAL[3 if k < 2 else 2])
            px(a, tx + nx * k + ux, ty + ny * k + uy, METAL[1])
        px(a, tx + nx * 4 + ux * 2, ty + ny * 4 + uy * 2, METAL[0])
    elif kind == "axe":
        for k in range(1, 5):
            for j in (-1, 0, 1, 2):
                px(a, tx + nx * k - ux * j, ty + ny * k - uy * j, METAL[3 if (k == 4) else (2 if j < 1 else 1)])
    elif kind == "pickaxe":
        for k in range(-4, 5):
            bend = abs(k) * .4
            px(a, tx + nx * k - ux * bend, ty + ny * k - uy * bend, METAL[3 if abs(k) < 2 else 2])
            px(a, tx + nx * k - ux * (bend - 1), ty + ny * k - uy * (bend - 1), METAL[1])
        px(a, tx, ty, METAL[0])
    elif kind == "scythe":
        for k in range(1, 9):
            bend = (k / 8) ** 2 * 3
            px(a, tx + nx * k + ux * bend, ty + ny * k + uy * bend, METAL[3 if k > 4 else 2])
            px(a, tx + nx * k + ux * (bend + 1), ty + ny * k + uy * (bend + 1), METAL[1])

def draw_tool(a, kind, hand, tip):
    dx, dy = tip[0] - hand[0], tip[1] - hand[1]
    L = math.hypot(dx, dy) or 1
    nx, ny = -dy / L, dx / L
    ox, oy = (1, 0) if abs(nx) > abs(ny) else (0, 1)
    line(a, hand[0] + ox, hand[1] + oy, tip[0] + ox, tip[1] + oy, [rc("wood", 1)])
    line(a, hand[0], hand[1], tip[0], tip[1], HANDLE)
    tool_head(a, kind, hand[0], hand[1], tip[0], tip[1])

def draw_can(a, x, y, tilt, pour=0):
    """Watering can (6×5) at hand; tilt 0..2; pour = number of drops."""
    shape = ["..oooo", ".obbBo", "obbbBo", "obbBBo", ".oooo."]
    cmap = {"o": CAN[0], "b": CAN[2], "B": CAN[1]}
    for j, row in enumerate(shape):
        for i, ch in enumerate(row):
            if ch != ".":
                px(a, x + i, y + j + (i * tilt) // 4, cmap[ch])
    sx, sy = x + 6, y + 1 + tilt
    for k in range(3):  # spout
        px(a, sx + k, sy - 1 + k * tilt // 2, CAN[1] if k < 2 else CAN[3])
    rng = random.Random(pour)
    for d in range(pour):
        px(a, sx + 2 + rng.randrange(0, 3), sy + 2 + d * 2 + rng.randrange(0, 2), hx("#8cc4c0"))

def hands(a, pts):
    for (x, y) in pts:
        px(a, x, y, SKIN); px(a, x, y + 1, hx("#c08660"))

# per-direction body grids (no tool), from make_assets
def body(direction, frame=0):
    if direction == "down": g = MA.FRONT
    elif direction == "up": g = MA.BACK
    else: g = MA.SIDE_TOP + MA.SIDE_LEGS_A
    a = MA.grid_img(g)
    if frame == 3:  # lean into the impact: shift down 1px
        a = np.concatenate([np.zeros((1, 16, 4), np.uint8), a[:-1]], axis=0)
    return a

SWING = {  # hand point, tip per frame; behind = tool drawn behind the body
    "down":  [((8, 18), (11, 3), True), ((8, 17), (13, 7), True), ((8, 19), (10, 25), False), ((8, 20), (8, 30), False)],
    "up":    [((8, 19), (12, 26), True), ((8, 18), (13, 12), False), ((8, 17), (10, 4), False), ((8, 16), (8, 1), False)],
    "right": [((9, 18), (3, 6), True), ((9, 17), (9, 2), False), ((10, 18), (15, 12), False), ((10, 19), (15, 27), False)],
}
SWEEP = {  # scythe: horizontal sweep
    "down":  [((8, 19), (2, 22)), ((8, 20), (4, 27)), ((8, 20), (11, 28)), ((8, 19), (14, 23))],
    "up":    [((8, 18), (14, 16)), ((8, 17), (12, 10)), ((8, 17), (5, 9)), ((8, 18), (2, 14))],
    "right": [((9, 19), (4, 22)), ((10, 20), (10, 28)), ((10, 20), (15, 25)), ((10, 19), (15, 17))],
}

def tool_frame(kind, direction, f):
    out = rgba(16, 32)
    b = body(direction, f)
    if kind == "water":
        out[:] = b
        hand = {"down": (9, 18), "up": (9, 17), "right": (10, 18)}[direction]
        tilt = [0, 1, 2, 2][f]
        cx = hand[0] - (2 if direction != "right" else 1)
        draw_can(out, cx, hand[1] - 1, tilt, pour=[0, 0, 3, 5][f])
        hands(out, [hand])
        return out
    if kind == "scythe":
        hand, tip = SWEEP[direction][f]
        out[:] = b
        draw_tool(out, kind, hand, tip)
        hands(out, [hand])
        return out
    hand, tip, behind = SWING[direction][f]
    if behind:
        draw_tool(out, kind, hand, tip)
        m = b[:, :, 3] > 0
        out[m] = b[m]
    else:
        out[:] = b
        draw_tool(out, kind, hand, tip)
    hands(out, [hand])
    return out

def farmer_sheet():
    walk = [MA.frames_front(MA.FRONT), MA.frames_front(MA.BACK), MA.frames_side()]
    base = np.concatenate([np.concatenate([MA.grid_img(g) for g in fr], axis=1) for fr in walk], axis=0)
    rows = ["walk-down", "walk-up", "walk-right"]
    blocks = [base]
    for kind in ("hoe", "axe", "pickaxe", "water", "scythe"):
        for d in ("down", "up", "right"):
            row = np.concatenate([tool_frame(kind, d, f) for f in range(4)], axis=1)
            blocks.append(row); rows.append(f"{kind}-{d}")
    sheet = np.concatenate(blocks, axis=0)
    save(sheet, "sprites/farmer.png")
    os.makedirs(f"{OUT}/sprites", exist_ok=True)
    json.dump({"frame": [16, 32], "fps": {"walk": 8, "tool": 12}, "mirrorLeft": True, "rows": rows},
              open(f"{OUT}/sprites/farmer.json", "w"), indent=2)
    return sheet

# ---------------------------------------------------------------- icons
def sprite_to(a, s, ox=0, oy=0):
    for y in range(s.h):
        for x in range(s.w):
            if s.a[y, x]: px(a, ox + x, oy + y, s.c[y, x])

def icon_wood():
    s = Sprite(16, 16)
    for k, (cx, cy) in enumerate(((5, 10), (11, 10), (8, 6))):
        for y in range(16):
            for x in range(16):
                d = ((x + .5 - cx) / 3.6) ** 2 + ((y + .5 - cy) / 3.2) ** 2
                if d <= 1:
                    ring = (math.hypot(x + .5 - cx, (y + .5 - cy) * 1.1) % 2) < 1
                    c = rc("wood", 5 if ring else 4) if d < .55 else rc("wood", 2 if x > cx else 3)
                    s.put(x, y, c)
    return s.outline()

def icon_stone():
    s = Sprite(16, 16)
    shade_field(height_caps(16, 16, [(8, 9, 5.5), (5, 10, 3.5), (11, 10, 3.5)], flat=.75), "stone", s, seed=3)
    return s.outline()

def icon_fiber():
    s = Sprite(16, 16)
    for k in range(7):
        x0 = 4 + k
        for y in range(2, 14):
            bend = int(((y - 8) / 6) ** 2 * (k - 3) * .8)
            s.put(x0 + bend, y, rc("grass", 4 if k % 2 else 3))
    for x in range(4, 12):
        s.put(x, 8, rc("straw", 4)); s.put(x, 9, rc("straw", 2))
    return s.outline()

def icon_acorn():
    s = Sprite(16, 16)
    shade_field(height_caps(16, 16, [(8, 10, 4.2)], flat=1), "pump", s, seed=2)
    for y in range(4, 8):
        for x in range(4, 13):
            if ((x + .5 - 8.5) / 4.6) ** 2 + ((y + .5 - 7) / 2.4) ** 2 <= 1:
                s.put(x, y, rc("wood", 2 if (x + y) % 2 else 3))
    s.put(8, 3, rc("wood", 3)); s.put(9, 2, rc("wood", 2))
    return s.outline()

def icon_tool(kind):
    a = rgba(16, 16)
    if kind == "watering-can":
        big = ["....oooo....",
               "...o....o...",
               "..oooooooooo",
               ".obbbbbbBBo.ooo",
               ".obbbbbbBBoBBo.",
               ".obBbbbbBBBBo..",
               ".obbbbbbBBo....",
               ".obbbbbBBBo....",
               "..oooooooo....."]
        cmap = {"o": CAN[0], "b": CAN[2], "B": CAN[1]}
        for j, row in enumerate(big):
            for i, ch in enumerate(row):
                if ch in cmap: px(a, i, 4 + j, cmap[ch])
        px(a, 3, 7, CAN[3]); px(a, 3, 8, CAN[3])
        return a
    hand, tip = (2, 14), (9, 5)
    if kind == "scythe": hand, tip = (2, 14), (8, 4)
    line(a, hand[0], hand[1], tip[0], tip[1], [rc("wood", 4), rc("wood", 3), rc("wood", 2)])
    tool_head(a, {"hoe": "hoe", "axe": "axe", "pickaxe": "pickaxe", "scythe": "scythe"}[kind], hand[0], hand[1], tip[0], tip[1])
    # dark outline around opaque pixels (outer)
    m = a[:, :, 3] > 0
    pm = np.pad(m, 1)
    edge = pm[2:, 1:-1] | pm[:-2, 1:-1] | pm[1:-1, 2:] | pm[1:-1, :-2]
    edge &= ~m
    a[edge, :3] = OUTLINE; a[edge, 3] = 255
    return a

def icon_apple():
    s = Sprite(16, 16)
    shade_field(height_caps(16, 16, [(6.5, 9, 4.8), (9.5, 9, 4.8)], flat=1), "red", s, seed=4)
    s.put(8, 4, rc("wood", 2)); s.put(8, 3, rc("wood", 3)); s.put(9, 3, rc("leaf", 3)); s.put(10, 2, rc("leaf", 4))
    return s.outline()

def icon_blackberry():
    s = Sprite(16, 16)
    berries = [(6, 7), (9, 7), (5, 10), (8, 10), (11, 10), (7, 13), (10, 13)]
    for (cx, cy) in berries:
        for y in range(cy - 2, cy + 2):
            for x in range(cx - 2, cx + 2):
                if math.hypot(x + .5 - cx, y + .5 - cy) <= 1.9:
                    c = hx("#5a3a6a") if (x < cx and y < cy) else (hx("#3a2248") if x <= cx else hx("#24142e"))
                    s.put(x, y, c)
        s.put(cx - 1, cy - 1, hx("#9a7aa8"))
    for (x, y, i) in ((8, 4, 3), (7, 3, 4), (9, 3, 3), (8, 5, 2)):
        s.put(x, y, rc("leaf", i))
    return s.outline()

def arr_of(s, w=16, h=16):
    a = rgba(w, h); sprite_to(a, s, (w - s.w) // 2, h - s.h); return a

# ---------------------------------------------------------------- stump and tree stages
def stump():
    """Same width, colours and base height as the trunk of tree-oak (tree_sprite rows 51-61)."""
    s = Sprite(32, 32)
    top = 18
    for y in range(top, 28):
        ty = y + 34                      # matching row in the tree sprite
        half = 4 + max(0, ty - 54) * .7
        for x in range(int(16 - half), int(16 + half) + 1):
            t = (x - (16 - half)) / (2 * half)
            i = 4 if t < .25 else (3 if t < .5 else (2 if t < .8 else 1))
            if (x * 3 + ty // 2) % 5 == 0 and .2 < t < .9: i -= 1
            s.put(x, y, rc("wood", i))
    for y in range(top - 3, top + 2):    # cut top with growth rings
        for x in range(10, 23):
            d = ((x + .5 - 16.5) / 5) ** 2 + ((y + .5 - top) / 2.2) ** 2
            if d <= 1:
                r = math.hypot((x + .5 - 16.5) / 5, (y + .5 - top) / 2.2)
                s.put(x, y, rc("wood", 5) if int(r * 4) % 2 == 0 else rc("wood", 4))
    s.put(16, top, rc("wood", 2))
    return s.outline()

def small_tree(w, h, n, spread, rmin, rmax, trunk_h, seed):
    r = random.Random(seed)
    s = Sprite(w, h)
    cx = w / 2
    fh = h - trunk_h + 4
    for y in range(int(fh * .5), h - 1):
        for x in range(int(cx) - 1, int(cx) + 2):
            s.put(x, y, rc("wood", 4 if x < cx else (3 if x < cx + 1 else 2)))
    caps = []
    for _ in range(n):
        a = r.uniform(0, 2 * math.pi); d = r.random() ** .6
        caps.append((cx + math.cos(a) * d * spread[0], fh * .5 + math.sin(a) * d * spread[1], r.uniform(rmin, rmax)))
    hf = height_caps(w, fh, caps)
    fol = Sprite(w, fh)
    shade_field(hf, "leaf", fol, ao=.5, seed=seed, texture=.06)
    for y in range(fh):
        for x in range(w):
            if fol.a[y, x] and r.random() < .08: fol.c[y, x] = rc("leafo", r.choice((2, 3)))
    fol.outline()
    for y in range(fh):
        for x in range(w):
            if fol.a[y, x]: s.c[y, x] = fol.c[y, x]; s.a[y, x] = True
    return s.outline()

def seed_stage():
    s = Sprite(16, 16)
    for x in range(4, 12):
        s.put(x, 13, rc("soil", 3)); s.put(x, 14, rc("soil", 1))
    s.put(7, 12, rc("soil", 4)); s.put(8, 12, rc("soil", 3))
    for (x, y, i) in ((8, 11, 2), (8, 10, 3), (7, 9, 4), (9, 9, 3)):
        s.put(x, y, rc("leaf", i))
    return s

if __name__ == "__main__":
    sheet = farmer_sheet()
    icons = {
        "item.wood": arr_of(icon_wood()), "item.stone": arr_of(icon_stone()), "item.fiber": arr_of(icon_fiber()),
        "item.tree-seed": arr_of(icon_acorn()), "food.apple": arr_of(icon_apple()), "food.blackberry": arr_of(icon_blackberry()),
        "tool.hoe": icon_tool("hoe"), "tool.axe": icon_tool("axe"), "tool.pickaxe": icon_tool("pickaxe"),
        "tool.scythe": icon_tool("scythe"), "tool.watering-can": icon_tool("watering-can"),
    }
    for k, a in icons.items():
        save(a, f"items/{k}.png")
    save(MA.sprite_rgba(stump(), 32, 32)[0], "sprites/stump.png")
    save(MA.sprite_rgba(seed_stage(), 16, 16)[0], "sprites/tree-oak-stage-0.png")
    save(MA.sprite_rgba(small_tree(16, 32, 9, (4, 5), 2.8, 3.8, 8, 31), 16, 32)[0], "sprites/tree-oak-stage-1.png")
    save(MA.sprite_rgba(small_tree(32, 48, 26, (10, 10), 4, 6, 11, 32), 32, 48)[0], "sprites/tree-oak-stage-2.png")
    print("ok", sheet.shape)
