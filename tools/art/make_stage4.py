"""Stage 4 art: fruit trees and bushes (bare + fruit overlays + growth stages), auto-connecting
wattle fence, gate, chest, item icons, HUD coin.

Usage: python3 tools/art/make_stage4.py   (writes into public/assets)
"""
import math, os, random
import numpy as np
from PIL import Image
import art_lib as art2
from art_lib import Sprite, hx, rc, height_caps, shade_field
import make_sprites as MA
import make_stage2 as S2

OUT = os.environ.get("ART_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets")

def save(arr, rel):
    p = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    Image.fromarray(arr.astype(np.uint8), "RGBA").save(p)

def rgba(w, h):
    return np.zeros((h, w, 4), dtype=np.uint8)

def px(a, x, y, c):
    if 0 <= x < a.shape[1] and 0 <= y < a.shape[0]:
        a[y, x, :3] = np.clip(c, 0, 255); a[y, x, 3] = 255

def outline_arr(a):
    m = a[:, :, 3] > 0
    pm = np.pad(m, 1)
    edge = (pm[2:, 1:-1] | pm[:-2, 1:-1] | pm[1:-1, 2:] | pm[1:-1, :-2]) & ~m
    out = a.copy()
    out[edge, :3] = hx("#20150d"); out[edge, 3] = 255
    return out

# ---------------------------------------------------------------- fruit plants
def fruit_overlays(base, spots, draw_fruit, n=3):
    """base: RGBA canvas of the plant; returns overlays with 1..n fruits (only fruit pixels)."""
    out = []
    for k in range(1, n + 1):
        o = rgba(base.shape[1], base.shape[0])
        for (x, y) in spots[:k]:
            draw_fruit(o, x, y)
        out.append(o)
    return out

def apple(o, x, y):
    cols = [[3, 4, 3], [2, 3, 2], [1, 2, 1]]
    for j in range(3):
        for i in range(3):
            if (i, j) in ((0, 0), (2, 0)): continue
            px(o, x + i, y + j, rc("red", cols[j][i] + (1 if (i, j) == (1, 0) else 0)))
    px(o, x + 1, y - 1, rc("wood", 2))
    px(o, x, y, rc("red", 5))
    # thin dark rim below for contrast
    for i in range(3):
        px(o, x + i, y + 3, hx("#3a1410"))

def berries(o, x, y):
    for (dx, dy) in ((0, 0), (3, 0), (1, 2)):
        bx, by = x + dx, y + dy
        px(o, bx, by, hx("#6a4a7a")); px(o, bx + 1, by, hx("#3a2248"))
        px(o, bx, by + 1, hx("#3a2248")); px(o, bx + 1, by + 1, hx("#1e1028"))

def tree_apple():
    bare = MA.sprite_rgba(art2.tree_sprite(5, apples=False), 64, 80)[0]
    spots = [(22, 22), (36, 18), (29, 34)]
    return bare, fruit_overlays(bare, spots, apple)

def bush_bare():
    s = art2.leafy([(16, 14, 9), (9, 19, 7), (23, 19, 7), (16, 21, 8), (12, 11, 6), (21, 11, 6)], w=32, h=30, seed=17)
    return MA.sprite_rgba(s.outline(), 32, 32)[0]

def bush_blackberry():
    bare = bush_bare()
    spots = [(9, 14), (19, 11), (15, 21)]
    return bare, fruit_overlays(bare, spots, berries)

def sprout():
    return MA.sprite_rgba(S2.seed_stage(), 16, 16)[0]

def small_bush():
    s = art2.leafy([(8, 22, 5), (5, 25, 4), (11, 25, 4)], w=16, h=30, seed=23)
    return MA.sprite_rgba(s.outline(), 16, 32)[0]

# ---------------------------------------------------------------- fences
W1, W2, W3, W4, W0 = (rc("wood", i) for i in (1, 2, 3, 4, 0))

def h_rails(a, x0, x1):
    for row in range(3):
        y = 15 + row * 4
        for x in range(x0, x1):
            behind = (x // 3 + row) % 2 == 0
            wave = 1 if (x % 6) in (2, 3) and row % 2 == 0 else 0
            yy = y + (0 if behind else wave)
            px(a, x, yy, rc("wood", 3 if behind else 4)); px(a, x, yy + 1, rc("wood", 2 if behind else 3)); px(a, x, yy + 2, W1)

def v_rails(a, y0, y1):
    """North-south run seen from the side: a narrow band of stacked twigs."""
    for y in range(y0, y1):
        r = y % 3
        for x in range(5, 11):
            i = 4 if r == 0 else (3 if r == 1 else 1)
            if (x + y // 3) % 4 == 0 and r != 2: i -= 1
            px(a, x, y, rc("wood", i))

def post(a, top=9, bottom=31):
    for y in range(top, bottom):
        px(a, 6, y, W4); px(a, 7, y, W3); px(a, 8, y, W3); px(a, 9, y, W2)
    px(a, 7, top - 1, W3); px(a, 8, top - 1, W4)

def fence_frame(mask):
    a = rgba(16, 32)
    if mask & 1: v_rails(a, 0, 14)
    if mask & 8: h_rails(a, 0, 8)
    if mask & 2: h_rails(a, 8, 16)
    post(a)
    if mask & 4: v_rails(a, 28, 32)
    return outline_inner(a)

def outline_inner(a):
    """dark pixel under/right of every opaque pixel that borders transparency (keeps the 16×32 frame)."""
    m = a[:, :, 3] > 0
    out = a.copy()
    h, w = m.shape
    for y in range(h):
        for x in range(w):
            if not m[y, x]: continue
            below = y + 1 >= h or not m[y + 1, x]
            right = x + 1 >= w or not m[y, x + 1]
            left = x == 0 or not m[y, x - 1]
            top = y == 0 or not m[y - 1, x]
            if below or right: out[y, x, :3] = (a[y, x, :3] * .25 + hx("#20150d") * .75)
            elif left or top: out[y, x, :3] = a[y, x, :3] * .7
    return out

def fence_sheet():
    return np.concatenate([fence_frame(m) for m in range(16)], axis=1)

def gate_frames():
    frames = []
    # horizontal closed: plank door across the tile with a diagonal brace
    a = rgba(16, 32)
    for y in range(13, 28):
        for x in range(0, 16):
            i = 4 if x % 4 == 0 else 3
            if y in (13, 27): i = 2
            px(a, x, y, rc("wood", i))
    for k in range(14):
        px(a, 1 + k, 26 - k, W2); px(a, 2 + k, 26 - k, W1)
    for y in (16, 24):
        for x in range(16): px(a, x, y, W2)
    px(a, 13, 20, rc("stone", 4)); px(a, 13, 21, rc("stone", 2))
    frames.append(outline_inner(a))
    # horizontal open: door swung toward the viewer, seen edge-on at the left
    a = rgba(16, 32)
    for y in range(13, 31):
        px(a, 0, y, W4); px(a, 1, y, W3); px(a, 2, y, W2)
    frames.append(outline_inner(a))
    # vertical closed: narrow door along the north-south line
    a = rgba(16, 32)
    for y in range(4, 31):
        for x in range(5, 11):
            i = 4 if y % 4 == 0 else 3
            if x in (5, 10): i = 2
            px(a, x, y, rc("wood", i))
    frames.append(outline_inner(a))
    # vertical open: door swung east, seen as a short plank
    a = rgba(16, 32)
    for x in range(6, 16):
        px(a, x, 26, W4); px(a, x, 27, W3); px(a, x, 28, W2)
    frames.append(outline_inner(a))
    return np.concatenate(frames, axis=1)

def chest_frames():
    def box(open_):
        s = Sprite(16, 16)
        for y in range(7, 15):
            for x in range(1, 15):
                i = 4 if x < 4 else (3 if x < 11 else 2)
                if (y - 7) % 3 == 2: i -= 1
                s.put(x, y, rc("wood", i))
        for y in range(7, 15):
            s.put(4, y, rc("stone", 3)); s.put(11, y, rc("stone", 2))
        if open_:
            for y in range(2, 7):  # raised lid seen from the front, dark inside
                for x in range(1, 15):
                    s.put(x, y, rc("wood", 2 if y < 4 else 1))
            for x in range(2, 14):
                s.put(x, 7, hx("#1a0f08")); s.put(x, 8, hx("#2a1a10"))
        else:
            for y in range(4, 8):
                for x in range(1, 15):
                    s.put(x, y, rc("wood", 5 if y == 4 else 4) if x < 11 else rc("wood", 3))
            s.put(7, 7, rc("straw", 4)); s.put(8, 7, rc("straw", 3)); s.put(7, 8, rc("straw", 2)); s.put(8, 8, rc("straw", 2))
        return MA.sprite_rgba(s.outline(), 16, 16)[0]
    return np.concatenate([box(False), box(True)], axis=1)

# ---------------------------------------------------------------- icons
def icon_sapling(kind):
    s = Sprite(16, 16)
    for y in range(11, 15):  # burlap root ball
        half = 3.5 - abs(y - 12.5) * .6
        for x in range(int(8 - half), int(8 + half) + 1):
            s.put(x, y, rc("canvas", 3 if x < 8 else 2))
    for x in range(5, 12): s.put(x, 11, rc("red", 2))
    for y in range(5, 11): s.put(8, y, rc("wood", 3))
    leaves = [(6, 4), (7, 3), (9, 3), (10, 4), (8, 2), (7, 5), (9, 5), (6, 6), (10, 6)]
    for (x, y) in leaves: s.put(x, y, rc("grass", 4 if y < 4 else 3))
    if kind == "apple": s.put(10, 5, rc("red", 4)); s.put(10, 6, rc("red", 2))
    else: s.put(6, 7, hx("#3a2248")); s.put(10, 7, hx("#3a2248"))
    return MA.sprite_rgba(s.outline(), 16, 16)[0]

def crop16(sheet, x0, y0, w, h):
    sub = sheet[y0:y0 + h, x0:x0 + w]
    a = rgba(16, 16)
    im = Image.fromarray(sub, "RGBA")
    if w > 16 or h > 16:
        sc = min(16 / w, 16 / h)
        im = im.resize((max(1, int(w * sc)), max(1, int(h * sc))), Image.NEAREST)
    arr = np.array(im)
    oy, ox = 16 - arr.shape[0], (16 - arr.shape[1]) // 2
    a[oy:, ox:ox + arr.shape[1]] = arr
    return a

def icon_path(kind, tileset, idx):
    t = tileset[idx]
    a = rgba(16, 16)
    a[2:14, 2:14] = t[2:14, 2:14]
    a[2:14, 2:14, 3] = 255
    return outline_arr(a[1:15, 1:15].repeat(1, 0)[:, :]) if False else outline_arr(a)

def coin():
    s = Sprite(12, 12)
    shade_field(height_caps(12, 12, [(6, 6, 5.2)], flat=.5), "straw", s, seed=1, texture=0)
    for y in range(4, 8): s.put(6, y, rc("straw", 2))
    s.put(5, 4, rc("straw", 2)); s.put(7, 7, rc("straw", 2))
    return MA.sprite_rgba(s.outline(), 12, 12)[0]

if __name__ == "__main__":
    bare, ov = tree_apple()
    save(bare, "sprites/tree-apple.png")
    for k, o in enumerate(ov, 1): save(o, f"sprites/tree-apple-fruit-{k}.png")
    save(sprout(), "sprites/tree-apple-stage-0.png")
    save(MA.sprite_rgba(S2.small_tree(16, 32, 9, (4, 5), 2.8, 3.8, 8, 41), 16, 32)[0], "sprites/tree-apple-stage-1.png")
    save(MA.sprite_rgba(S2.small_tree(32, 48, 26, (10, 10), 4, 6, 11, 42), 32, 48)[0], "sprites/tree-apple-stage-2.png")
    bare, ov = bush_blackberry()
    save(bare, "sprites/bush-blackberry.png")
    for k, o in enumerate(ov, 1): save(o, f"sprites/bush-blackberry-fruit-{k}.png")
    save(sprout(), "sprites/bush-blackberry-stage-0.png")
    save(small_bush(), "sprites/bush-blackberry-stage-1.png")
    fs = fence_sheet(); save(fs, "sprites/fence-wattle-auto.png")
    gs = gate_frames(); save(gs, "sprites/gate.png")
    cs = chest_frames(); save(cs, "sprites/chest.png")
    save(icon_sapling("apple"), "items/sapling.apple.png")
    save(icon_sapling("blackberry"), "items/sapling.blackberry.png")
    save(outline_arr(crop16(fs, 16 * 10, 12, 16, 20)[:, :]) if False else crop16(fs, 16 * 10, 10, 16, 22), "items/place.fence-wattle.png")
    save(crop16(gs, 0, 10, 16, 20), "items/place.gate.png")
    save(cs[:, :16], "items/place.chest.png")
    save(coin(), "ui/coin.png")
    print("ok")
