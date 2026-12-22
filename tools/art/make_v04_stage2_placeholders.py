"""PLACEHOLDER art for v0.4 stage 2, until Gemini sheets 19-23 arrive (see docs/ASSETS.md).

Each image is built from art the game already has (recoloured, scaled, recombined) or drawn from a
pixel map, carries the project's 1 px magenta marker in its top-left corner and is listed in
public/assets/placeholders.json, so it is easy to find and replace 1:1.

Usage: python3 tools/art/make_v04_stage2_placeholders.py [--force]
Files that exist and are not listed in placeholders.json (real art) are left alone unless --force.
"""
import json
import os

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "public", "assets")
SPR = os.path.join(ASSETS, "sprites")
ITEMS = os.path.join(ASSETS, "items")
MARK = (255, 0, 255, 255)
made = []


def load(rel):
    return Image.open(os.path.join(SPR, rel)).convert("RGBA")


LISTING = os.path.join(ASSETS, "placeholders.json")
LISTED = set(json.load(open(LISTING))) if os.path.exists(LISTING) else set()
FORCE = "--force" in __import__("sys").argv


def save(img, rel, folder=SPR):
    path = os.path.join(folder, rel)
    key_ = os.path.relpath(path, ASSETS).replace(os.sep, "/")
    # never over real art: a file that exists and is not listed as a placeholder stays (--force to redo)
    if os.path.exists(path) and key_ not in LISTED and not FORCE:
        return
    img = img.copy()
    img.putpixel((0, 0), MARK)
    path = os.path.join(folder, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    made.append(os.path.relpath(path, ASSETS).replace(os.sep, "/"))


def arr(img):
    return np.array(img).astype(np.float32)


def img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")


def grade(im, sat=1.0, mul=(1, 1, 1), add=(0, 0, 0)):
    """Desaturate towards grey by `sat`, then scale and shift the channels."""
    a = arr(im)
    g = a[..., :3].mean(axis=2, keepdims=True)
    a[..., :3] = g + (a[..., :3] - g) * sat
    a[..., :3] = a[..., :3] * np.array(mul) + np.array(add)
    return img(a)


def fit(im, w, h, resample=Image.LANCZOS):
    """Scale to fit w x h, bottom-centred on a transparent canvas; alpha hardened (pixel art)."""
    s = min(w / im.width, h / im.height)
    small = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), resample)
    a = arr(small)
    a[..., 3] = np.where(a[..., 3] > 110, 255, 0)
    out = Image.new("RGBA", (w, h))
    out.alpha_composite(img(a), ((w - small.width) // 2, h - small.height))
    return out


def outline(im, color=(32, 20, 13, 255)):
    a = np.array(im)
    m = a[..., 3] > 0
    p = np.pad(m, 1)
    edge = (p[2:, 1:-1] | p[:-2, 1:-1] | p[1:-1, 2:] | p[1:-1, :-2]) & ~m
    a[edge] = color
    return Image.fromarray(a, "RGBA")


def pixel_map(art, pal, size=16):
    rows = art.strip("\n").split("\n")
    out = Image.new("RGBA", (size, size))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch in pal:
                out.putpixel((x, y), pal[ch] + (255,))
    return out


# ---------------------------------------------------------------- places

def house_abandoned():
    h = grade(load("house.png"), sat=0.45, mul=(0.82, 0.8, 0.78))
    a = np.array(h)
    # windows go dark, a few shingles missing, weeds at the walls
    blue = (a[..., 2] > a[..., 0] + 25) & (a[..., 3] > 0)
    a[blue, :3] = (40, 38, 44)
    rng = np.random.default_rng(7)
    for _ in range(9):
        x, y = rng.integers(14, 82), rng.integers(10, 40)
        a[y:y + 2, x:x + 3, :3] = (34, 26, 20)
    h = Image.fromarray(a, "RGBA")
    out = fit(h, 64, 64)
    b = np.array(out)
    for x in range(4, 60, 3):
        if rng.random() < 0.6:
            b[61 - rng.integers(0, 4):62, x, :] = (78, 104, 40, 255)
    save(Image.fromarray(b, "RGBA"), "places/house-abandoned.png")


def shed_ruin():
    h = grade(load("house.png").crop((0, 0, 96, 88)), sat=0.3, mul=(0.78, 0.7, 0.62))
    a = np.array(h)
    a[(a[..., 2] > a[..., 0] + 25) & (a[..., 3] > 0), :3] = (36, 30, 26)
    out = fit(Image.fromarray(a, "RGBA"), 48, 48)
    # sagging roof: shift the right half of the roof down a little
    b = np.array(out)
    b[6:20, 26:] = np.roll(b[6:20, 26:], 2, axis=0)
    save(Image.fromarray(b, "RGBA"), "places/shed-ruin.png")


def hollow_tree():
    s = load("codru/stump-big.png")
    tall = s.resize((s.width, int(s.height * 1.45)), Image.NEAREST)
    out = fit(tall, 32, 48, Image.NEAREST)
    a = np.array(out)
    ys, xs = np.nonzero(a[..., 3])
    cx, cy = int(xs.mean()), int(ys.min() + (ys.max() - ys.min()) * 0.45)
    for y in range(cy - 5, cy + 6):
        for x in range(cx - 4, cx + 5):
            if ((x - cx) / 4.2) ** 2 + ((y - cy) / 5.5) ** 2 <= 1 and a[y, x, 3]:
                a[y, x, :3] = (22, 14, 10)
    a[cy + 2, cx + 1, :3] = (250, 236, 160)  # something glints inside
    save(Image.fromarray(a, "RGBA"), "places/hollow-tree.png")


def stone_pile():
    r = load("rock-small.png")
    box = r.getbbox()
    r = r.crop(box)
    out = Image.new("RGBA", (32, 32))
    for (x, y, s) in ((5, 14, 1.0), (15, 12, 1.1), (10, 18, 1.2)):
        rr = r.resize((max(1, int(r.width * s)), max(1, int(r.height * s))), Image.NEAREST)
        out.alpha_composite(rr, (x, 32 - rr.height - (32 - y - 14)))
    save(out, "places/stone-pile.png")


def camp_cold():
    c = load("places/camp-ground.png")
    a = np.array(c)
    ys, xs = np.nonzero((a[..., 0] < 120) & (a[..., 1] < 110) & (a[..., 2] < 100) & (a[..., 3] > 0) & (np.abs(a[..., 0].astype(int) - a[..., 2].astype(int)) < 30))
    cx, cy = (int(np.median(xs)), int(np.median(ys))) if len(xs) else (48, 40)
    crop = c.crop((cx - 16, cy - 18, cx + 16, cy + 14))
    crop = grade(crop, sat=0.5, mul=(0.8, 0.8, 0.8))
    a = np.array(crop)
    # keep only the stones and ash: drop the grass around
    green = (a[..., 1] > a[..., 0] + 8) & (a[..., 1] > a[..., 2] + 8)
    a[green] = 0
    yy, xx = np.mgrid[0:32, 0:32]
    a[((xx - 16) / 13.0) ** 2 + ((yy - 18) / 9.0) ** 2 > 1] = 0
    # a cloth bundle beside it
    for y in range(20, 26):
        for x in range(23, 30):
            if ((x - 26.5) / 3.6) ** 2 + ((y - 23) / 3.2) ** 2 <= 1:
                a[y, x] = (150, 110, 70, 255) if y > 21 else (176, 136, 90, 255)
    a[19, 26] = (90, 60, 34, 255)
    save(outline(Image.fromarray(a, "RGBA")), "places/camp-cold.png")


def bear_den():
    c = grade(load("places/cave-entrance.png"), sat=0.7, mul=(1.0, 0.86, 0.68), add=(10, 0, -6))
    a = np.array(c)
    # roots over the mouth
    rng = np.random.default_rng(3)
    for _ in range(6):
        x = int(rng.integers(20, 60))
        for y in range(18, 30):
            if a[y, x, 3]:
                a[y, x, :3] = (70, 46, 26)
            x += int(rng.integers(-1, 2))
    # scratch marks on the left boulder, old bones at the mouth
    for k in range(3):
        a[24 + k * 2:26 + k * 2, 10:16, :3] = (200, 180, 150)
    for (x, y) in ((30, 58), (48, 59), (52, 57)):
        a[y, x:x + 4] = (226, 216, 196, 255)
    save(Image.fromarray(a, "RGBA"), "places/bear-den.png")


def thorns():
    b = load("codru/bramble.png")
    b = grade(b, sat=0.85, mul=(0.72, 0.82, 0.62))
    crop = b.crop((8, 0, 24, 32))
    a = np.array(crop)
    rng = np.random.default_rng(11)
    # red-brown thorny stems and their thorns
    for _ in range(5):
        x, y = int(rng.integers(1, 15)), int(rng.integers(14, 30))
        for k in range(6):
            if 0 <= y - k < 32 and 0 <= x + (k % 2) < 16:
                a[y - k, x + (k % 2)] = (122, 46, 34, 255)
        if x + 1 < 16:
            a[y - 3, x + 1] = (236, 220, 190, 255)
    # fill the bottom so the hedge closes the tile
    for x in range(16):
        top = 18 + int(rng.integers(-2, 2))
        for y in range(top, 31):
            if a[y, x, 3] == 0:
                a[y, x] = (48, 70, 30, 255) if (x + y) % 3 else (64, 88, 36, 255)
    save(outline(Image.fromarray(a, "RGBA")), "codru/thorn-hedge.png")
    stubs = Image.new("RGBA", (16, 16))
    s = np.array(stubs)
    for x in range(1, 15, 3):
        h = int(rng.integers(2, 5))
        s[15 - h:15, x] = (96, 64, 36, 255)
        s[15 - h, x] = (180, 150, 100, 255)
    for x in range(0, 16, 2):
        s[14:16, x] = (70, 92, 38, 255)
    save(Image.fromarray(s, "RGBA"), "codru/thorn-cut.png")


# ---------------------------------------------------------------- the bear

def old_bear():
    boar = load("wild/boar.png")
    meta = json.load(open(os.path.join(SPR, "wild/boar.json")))
    fw, fh = meta["frame"]
    rows = meta["rows"]
    take = {"idle-down": "idle-down", "idle-up": "idle-up", "walk-right": "walk-right", "charge-right": "charge-right",
            "angry-right": "angry-right", "rear-right": "angry-right", "swipe-right": "charge-right",
            "tired-right": "root-right", "hit": "hit", "calm": "ko"}
    cols = boar.width // fw
    out_rows = list(take)
    sheet = Image.new("RGBA", (cols * fw * 2, len(out_rows) * fh * 2))
    for r, name in enumerate(out_rows):
        src = rows.index(take[name])
        strip = boar.crop((0, src * fh, cols * fw, (src + 1) * fh))
        strip = strip.resize((strip.width * 2, strip.height * 2), Image.NEAREST)
        sheet.alpha_composite(strip, (0, r * fh * 2))
    # brown fur, a greyer muzzle (the boar's darkest greys become brown)
    a = arr(sheet)
    g = a[..., :3].mean(axis=2)
    fur = (a[..., 3] > 0) & (np.abs(a[..., 0] - a[..., 2]) < 30)
    a[fur, 0] = g[fur] * 1.25 + 14
    a[fur, 1] = g[fur] * 0.95 + 4
    a[fur, 2] = g[fur] * 0.7
    save(img(a), "enemy/old-bear.png")
    if "sprites/enemy/old-bear.png" in made:
        json.dump({"frame": [fw * 2, fh * 2], "mirrorLeft": True, "rows": out_rows}, open(os.path.join(SPR, "enemy/old-bear.json"), "w"), indent=2)


# ---------------------------------------------------------------- icons

PAGE = """
................
...OOOOOOOOO....
...OPPPPPPPPO...
...OPLLLLLPPPO..
...OPPPPPPPPPO..
...OPLLLLLLLPO..
...OPPPPPPPPPO..
...OPLLLLLLPPO..
...OPPPPSSPPPO..
...OPLLLSSSPPO..
...OPPPPPSPPPO..
...OPLLLLLLPPO..
...OPPPPPPPPdO..
...OPPPPPPPddO..
...OOOOOOOOOO...
................
"""
BOOTS = """
................
..OOOO...OOOO...
..OBBO...OBBO...
..ObbO...ObbO...
..OBBO...OBBO...
..OsBO...OsBO...
..OBBO...OBBO...
..OBBO...OBBO...
..OBBO...OBBO...
..OBBOO..OBBOO..
..OBBBBO.OBBBBO.
..OBBBBBOOBBBBBO
..ObbbbbOObbbbbO
..OOOOOOOOOOOOOO
................
................
"""
CLAW = """
................
...cc.......cc..
....c.......c...
.....c.....c....
......c...c.....
.......ccc......
.......OOO......
......OWWWO.....
......OWWwO.....
.......OWwO.....
.......OWwO.....
........OwO.....
........OwO.....
.........OO.....
................
................
"""
FUR = """
................
................
......OOOO......
....OOffffOO....
...OffFFFFffO...
..OfFFgFFgFFfO..
..OfFgFFFFgFfO..
..OfFFFgFFFFfO..
...OfFFFFFgfO...
...OffFgFFffO...
....OOfffOOO....
......OOO.......
................
................
................
................
"""


def icons():
    page = pixel_map(PAGE, {"O": (54, 36, 22), "P": (232, 214, 170), "L": (150, 120, 84), "S": (110, 76, 44), "d": (196, 172, 124)})
    for p in ("leaving", "stana", "oak", "east-house", "lost", "bear"):
        save(page, f"page.{p}.png", ITEMS)
    save(pixel_map(BOOTS, {"O": (36, 22, 14), "B": (98, 64, 38), "b": (70, 46, 28), "s": (150, 120, 70)}), "gear.swamp-boots.png", ITEMS)
    save(pixel_map(CLAW, {"O": (40, 28, 20), "W": (238, 228, 200), "w": (190, 174, 140), "c": (120, 84, 50)}), "product.bear-claw.png", ITEMS)
    save(pixel_map(FUR, {"O": (40, 26, 16), "f": (96, 66, 40), "F": (128, 92, 58), "g": (168, 150, 124)}), "product.bear-fur.png", ITEMS)


# ---------------------------------------------------------------- journal sketches

def sketch(src, name, crop=None):
    im = load(src)
    if crop:
        im = im.crop(crop)
    im = im.crop(im.getbbox())
    im = fit(im, 52, 36)
    a = np.array(im).astype(np.int32)
    m = a[..., 3] > 0
    lum = a[..., :3].mean(axis=2)
    p = np.pad(m, 1)
    edge = m & ~(p[2:, 1:-1] & p[:-2, 1:-1] & p[1:-1, 2:] & p[1:-1, :-2])
    gy = np.zeros_like(lum)
    gy[1:-1, 1:-1] = np.abs(lum[2:, 1:-1] - lum[:-2, 1:-1]) + np.abs(lum[1:-1, 2:] - lum[1:-1, :-2])
    lines = edge | (m & (gy > 70))
    dark = m & (lum < 90) & ~lines
    out = np.zeros((40, 56, 4), np.uint8)
    ink, hatch = (74, 50, 30, 255), (140, 104, 70, 170)
    for y in range(36):
        for x in range(52):
            if lines[y, x]:
                out[y + 2, x + 2] = ink
            elif dark[y, x] and (x + y) % 3 == 0:
                out[y + 2, x + 2] = hatch
    save(Image.fromarray(out, "RGBA"), f"journal/{name}.png")


def sketches():
    sketch("house.png", "house")
    sketch("places/stana.png", "stana")
    sketch("places/oak-ancient.png", "iele")
    sketch("places/bridge-broken.png", "bridge")
    sketch("places/camp-ground.png", "map")
    sketch("wild/boar.png", "bear", crop=(0, 5 * 24, 32, 6 * 24))


if __name__ == "__main__":
    house_abandoned()
    shed_ruin()
    hollow_tree()
    stone_pile()
    camp_cold()
    bear_den()
    thorns()
    old_bear()
    icons()
    sketches()
    if made:
        json.dump(sorted(LISTED | set(made)), open(LISTING, "w"), indent=2)
    print(len(made), "placeholders")
