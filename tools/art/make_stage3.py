"""Stage 3 art: crop sheets with 4 growth stages, seed and crop icons, hay.

Usage: python3 tools/art/make_stage3.py   (writes into public/assets)
"""
import math, os, random
import numpy as np
from PIL import Image
import art_lib as art2
from art_lib import Sprite, hx, rc, height_caps, shade_field
import make_sprites as MA

OUT = os.environ.get("ART_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets")

def save(arr, rel):
    p = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    Image.fromarray(arr.astype(np.uint8), "RGBA").save(p)

def arr16(s):
    return MA.sprite_rgba(s, 16, 16)[0]

def near(a, col, tol=40):
    return np.all(np.abs(a[:, :, :3].astype(int) - col.astype(int)) <= tol, axis=2) & (a[:, :, 3] > 0)

def ramp_mask(a, ramp):
    m = np.zeros(a.shape[:2], bool)
    for c in art2.R[ramp]:
        m |= near(a, c, 6)
    return m

def recolor(a, src_ramp, dst_ramp, shift=0):
    out = a.copy()
    for i, c in enumerate(art2.R[src_ramp]):
        m = near(a, c, 6)
        out[m, :3] = rc(dst_ramp, i + shift)
    return out

def remove(a, ramp, fill=None):
    out = a.copy()
    m = ramp_mask(a, ramp)
    if fill is None:
        out[m] = 0
    else:
        out[m, :3] = fill; out[m, 3] = 255
    return out

def planted(seed):
    """Stage 0: a small mound of fresh soil with seeds peeking out."""
    r = random.Random(seed)
    s = Sprite(16, 16)
    for y in range(10, 14):
        half = 4 - abs(y - 11.5) * 1.2
        for x in range(int(8 - half), int(8 + half) + 1):
            s.put(x, y, rc("soil", 4 if y < 11 else (3 if y < 13 else 1)))
    for (x, y) in ((6, 10), (9, 11), (8, 9)):
        s.put(x, y, rc("straw", 4))
    s.put(8, 8, rc("leaf", 3))
    return s.outline(.6)

def seedling_sprite():
    s = Sprite(16, 16)
    for y in range(8, 13):
        s.put(8, y, rc("grass", 2))
    for (x, y, i) in ((5, 7, 4), (6, 7, 4), (6, 8, 3), (7, 8, 2), (9, 7, 3), (10, 6, 4), (11, 6, 5), (10, 7, 3), (9, 8, 2),
                      (7, 5, 4), (8, 5, 5), (8, 6, 4), (8, 7, 3)):
        s.put(x, y, rc("grass", i))
    s.put(7, 13, rc("soil", 3)); s.put(8, 13, rc("soil", 4)); s.put(9, 13, rc("soil", 3))
    s.put(8, 12, rc("grass", 1)); s.put(7, 9, rc("grass", 1)); s.put(9, 9, rc("grass", 1))
    return s

def crop_sheets():
    seedling = arr16(seedling_sprite())
    sheets = {}
    # radish: young = leaves only
    g = arr16(art2.crop_radish())
    young = remove(g, "pink")
    sheets["radish"] = [arr16(planted(1)), seedling, young, g]
    # wheat: young = green stalks, no golden heads
    g = arr16(art2.crop_wheat())
    young = recolor(g, "straw", "grass", -1)
    sheets["wheat"] = [arr16(planted(2)), seedling, young, g]
    # potato: young = no flowers
    g = arr16(art2.crop_potato())
    young = g.copy()
    for c in (hx("#f2eee2"), hx("#e0b040")):
        m = near(young, c, 8); young[m, :3] = rc("leaf", 3)
    sheets["potato"] = [arr16(planted(3)), seedling, young, g]
    # tomato: young = bush on its stake without fruit
    g = arr16(art2.crop_tomato())
    young = remove(g, "red", fill=rc("leaf", 2))
    sheets["tomato"] = [arr16(planted(4)), seedling, young, g]
    for name, frames in sheets.items():
        save(np.concatenate(frames, axis=1), f"crops/{name}.png")
    return sheets

# ---------------------------------------------------------------- icons
def seed_bag(label_ramp, label_i=3):
    s = Sprite(16, 16)
    for y in range(4, 15):
        half = 3.2 + (y - 4) * .35 if y < 12 else 6 - (y - 12) * .6
        for x in range(int(8 - half), int(8 + half) + 1):
            t = (x - (8 - half)) / (2 * half)
            s.put(x, y, rc("canvas", 4 if t < .3 else (3 if t < .7 else 2)))
    for x in range(5, 12):  # tied neck
        s.put(x, 4, rc("canvas", 2))
    for (x, y) in ((6, 2), (7, 3), (9, 3), (10, 2), (8, 3)):
        s.put(x, y, rc("canvas", 3))
    s.put(7, 4, rc("red", 2)); s.put(8, 4, rc("red", 3)); s.put(9, 4, rc("red", 2))
    for y in range(8, 12):  # label: a dot of the crop's colour
        for x in range(6, 11):
            if math.hypot(x + .5 - 8.5, y + .5 - 10) <= 2.2:
                s.put(x, y, rc(label_ramp, label_i + (1 if x < 8 and y < 10 else 0)))
    return s.outline()

def icon_radish():
    s = Sprite(16, 16)
    shade_field(height_caps(16, 16, [(8, 10, 4.2)], flat=1), "pink", s, seed=2)
    for y in range(13, 16): s.put(8, y, rc("pink", 2))
    for (x, y, i) in ((6, 4, 3), (7, 5, 2), (8, 3, 4), (8, 4, 3), (9, 5, 2), (10, 4, 3), (5, 3, 4), (11, 3, 4), (8, 6, 2), (7, 6, 1), (9, 6, 1)):
        s.put(x, y, rc("leaf", i))
    return s.outline()

def icon_wheat():
    s = Sprite(16, 16)
    for x in range(5, 12):
        for y in range(7, 15):
            spread = (y - 9) * .35 if y > 9 else 0
            if abs(x - 8) <= 3 + spread:
                s.put(x, y, rc("straw", 3 if (x + y) % 3 else 2))
    for x0 in (5, 7, 9, 11):
        for y in range(1 + (x0 // 2) % 2, 8):
            s.put(x0, y, rc("straw", 5 if y % 2 else 4)); s.put(x0 + 1 if x0 < 11 else x0 - 1, y, rc("straw", 3))
    for x in range(4, 13):
        s.put(x, 9, rc("red", 3)); s.put(x, 10, rc("red", 2))
    return s.outline()

def icon_potato():
    s = Sprite(16, 16)
    shade_field(height_caps(16, 16, [(6, 10, 3.6), (10, 9, 3.8)], flat=.9), "path", s, seed=5)
    for (x, y) in ((5, 9), (10, 8), (11, 11), (7, 12)):
        if s.a[y, x]: s.c[y, x] = rc("path", 1)
    return s.outline()

def icon_tomato():
    s = Sprite(16, 16)
    shade_field(height_caps(16, 16, [(8, 10, 5)], flat=.95), "red", s, seed=6)
    for (x, y, i) in ((8, 4, 2), (7, 5, 3), (9, 5, 3), (6, 5, 2), (10, 5, 2), (8, 3, 3)):
        s.put(x, y, rc("leaf", i))
    return s.outline()

def icon_hay():
    s = Sprite(16, 16)
    r = random.Random(7)
    for x in range(3, 13):
        for y in range(4, 14):
            if abs(x - 8) <= 5 - abs(y - 9) * .25:
                s.put(x, y, rc("straw", r.choice((2, 3, 3, 4, 4, 5))))
    for x in range(3, 14):
        s.put(x, 8, rc("wood", 2)); s.put(x, 9, rc("wood", 3))
    return s.outline()

if __name__ == "__main__":
    crop_sheets()
    icons = {
        "seed.radish": seed_bag("pink"), "seed.wheat": seed_bag("straw"), "seed.potato": seed_bag("path", 2),
        "seed.tomato": seed_bag("red"), "crop.radish": icon_radish(), "crop.wheat": icon_wheat(),
        "crop.potato": icon_potato(), "crop.tomato": icon_tomato(), "item.hay": icon_hay(),
    }
    for k, s in icons.items():
        save(arr16(s), f"items/{k}.png")
    print("ok")
