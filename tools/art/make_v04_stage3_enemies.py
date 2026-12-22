"""PLACEHOLDER art for v0.4 stage 3 enemies, until Gemini sheet 24 arrives (see docs/ASSETS.md).

- sprites/enemy/wolf.png (32x24 frames): the fox recoloured grey.
- sprites/enemy/wolf-leader.png (40x28 frames): the same, 1.25x and darker.
- sprites/enemy/spiridus.png (16x24 frames): the village child scaled down, green clothes, red cap.
- items/product.wolf-pelt.png, items/product.wolf-fang.png: the bear fur and boar tusk recoloured.

Rows are named as the coming sheet will name them, so the import is 1:1. Every image carries the 1 px
magenta marker at (0, 0) and is listed in public/assets/placeholders.json.

Usage: python3 tools/art/make_v04_stage3_enemies.py [--force]
Files that exist and are not listed in placeholders.json (real art) are left alone unless --force.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "public", "assets")
SPR = os.path.join(ASSETS, "sprites")
ITEMS = os.path.join(ASSETS, "items")
MARK = (255, 0, 255, 255)
LISTING = os.path.join(ASSETS, "placeholders.json")
LISTED = set(json.load(open(LISTING))) if os.path.exists(LISTING) else set()
FORCE = "--force" in sys.argv
made = []

WOLF_ROWS = ["idle-down", "idle-up", "idle-right", "howl-right", "trot-right", "run-right", "crouch-right", "leap-right", "hit", "dead"]
SPIRIDUS_ROWS = ["idle-down", "idle-up", "sneak-right", "run-right", "grab-right", "laugh-right", "hit", "poof"]


def key(path):
    return os.path.relpath(path, ASSETS).replace(os.sep, "/")


def save(im, rel, folder=SPR, sheet=None):
    path = os.path.join(folder, rel)
    # never over real art: a file that exists and is not listed as a placeholder stays (--force to redo)
    if os.path.exists(path) and key(path) not in LISTED and not FORCE:
        return
    im = im.copy()
    im.putpixel((0, 0), MARK)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path)
    made.append(key(path))
    if sheet:
        json.dump(sheet, open(path[:-4] + ".json", "w"), indent=2)


def load(rel):
    return Image.open(os.path.join(SPR, rel)).convert("RGBA")


def arr(im):
    return np.array(im).astype(np.float32)


def img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")


def grade(im, sat=1.0, mul=(1, 1, 1), add=(0, 0, 0)):
    a = arr(im)
    g = a[..., :3].mean(axis=2, keepdims=True)
    a[..., :3] = g + (a[..., :3] - g) * sat
    a[..., :3] = a[..., :3] * np.array(mul) + np.array(add)
    return img(a)


def frames(sheet, meta, row):
    fw, fh = meta["frame"]
    r = meta["rows"].index(row)
    return [sheet.crop((c * fw, r * fh, (c + 1) * fw, (r + 1) * fh)) for c in range(sheet.width // fw)]


def shift(fr, dx=0, dy=0):
    out = Image.new("RGBA", fr.size)
    out.paste(fr, (dx, dy), fr)
    return out


def squash(fr, k):
    """Lower the body (a crouch): scale the height by k, feet stay on the ground."""
    small = fr.resize((fr.width, max(1, round(fr.height * k))), Image.NEAREST)
    out = Image.new("RGBA", fr.size)
    out.paste(small, (0, fr.height - small.height), small)
    return out


def belly_up(fr):
    bb = fr.getbbox()
    if not bb:
        return fr
    body = fr.crop(bb).transpose(Image.FLIP_TOP_BOTTOM)
    out = Image.new("RGBA", fr.size)
    out.paste(body, (bb[0], fr.height - body.height), body)
    return out


def build(rows, cols, fw, fh):
    out = Image.new("RGBA", (cols * fw, len(rows) * fh))
    for r, row in enumerate(rows):
        for c, fr in enumerate(row[:cols]):
            out.alpha_composite(fr, (c * fw, r * fh))
    return out


# ---------------------------------------------------------------- wolves

def wolf_frames():
    fox = load("wild/fox.png")
    meta = json.load(open(os.path.join(SPR, "wild/fox.json")))
    f = lambda row: frames(fox, meta, row)
    walk, run, sniff, sit = f("walk-right"), f("run-right"), f("sniff-right"), f("sit-right")
    rows = {
        "idle-down": f("idle-down"),
        "idle-up": f("idle-up"),
        "idle-right": sniff,
        "howl-right": [shift(x, 0, -1) for x in sit],
        "trot-right": walk,
        "run-right": run,
        "crouch-right": [squash(walk[0], 0.8)] * len(walk),
        "leap-right": [shift(x, 1, -3) for x in run],
        "hit": [shift(sniff[0], -1, 0)] * len(sniff),
        "dead": [belly_up(sniff[0])] * len(sniff),
    }
    return [rows[r] for r in WOLF_ROWS], fox.width // meta["frame"][0]


def wolves():
    rows, cols = wolf_frames()
    sheet = build(rows, cols, 32, 24)
    grey = grade(sheet, sat=0.18, mul=(0.92, 0.94, 0.98), add=(6, 6, 8))
    save(grey, "enemy/wolf.png", sheet={"frame": [32, 24], "mirrorLeft": True, "rows": WOLF_ROWS})
    # the leader: bigger and darker
    big = []
    for row in rows:
        out = []
        for fr in row:
            s = fr.resize((40, 30), Image.NEAREST)
            canvas = Image.new("RGBA", (40, 28))
            canvas.alpha_composite(s, (0, 0), (0, 2))
            out.append(canvas)
        big.append(out)
    lead = grade(build(big, cols, 40, 28), sat=0.12, mul=(0.7, 0.72, 0.78))
    save(lead, "enemy/wolf-leader.png", sheet={"frame": [40, 28], "mirrorLeft": True, "rows": WOLF_ROWS})


# ---------------------------------------------------------------- the spiriduș

def tiny(fr):
    """The child's frame scaled into 16x24, bottom-centred, with green clothes and a pointed red cap."""
    bb = fr.getbbox()
    out = Image.new("RGBA", (16, 24))
    if not bb:
        return out
    body = fr.crop(bb)
    s = min(14 / body.width, 19 / body.height)
    body = body.resize((max(1, round(body.width * s)), max(1, round(body.height * s))), Image.NEAREST)
    body = grade(body, sat=0.5, mul=(0.8, 1.0, 0.7))
    a = np.array(body)
    m = a[..., 3] > 0
    ys = np.where(m.any(axis=1))[0]
    top = ys[0] if len(ys) else 0
    cap = max(2, round(body.height * 0.22))
    for y in range(top, min(body.height, top + cap)):
        a[y, m[y]] = (186, 36, 32, 255)
    a[top, m[top]] = (220, 70, 56, 255)
    body = Image.fromarray(a, "RGBA")
    x0 = (16 - body.width) // 2
    y0 = 24 - body.height
    out.paste(body, (x0, y0), body)
    # the cap's tip, bent back
    xs = np.where(m[top])[0]
    if len(xs):
        tx = x0 + int(xs.mean())
        for dy, dx in ((1, 0), (2, -1), (3, -2)):
            if 0 <= y0 + top - dy and 0 <= tx + dx < 16:
                out.putpixel((tx + dx, y0 + top - dy), (186, 36, 32, 255))
    return out


def fade(fr, k, seed):
    """A puff: pixels drop out (k = share kept)."""
    a = np.array(fr)
    rng = np.random.default_rng(seed)
    a[rng.random(a.shape[:2]) > k, 3] = 0
    return Image.fromarray(a, "RGBA")


def spiridus():
    child = load("npc/child.png")
    meta = json.load(open(os.path.join(SPR, "npc/child.json")))
    f = lambda row: [tiny(x) for x in frames(child, meta, row)]
    cols = child.width // meta["frame"][0]
    walk, idle_r, idle_d = f("walk-right"), f("idle-right"), f("idle-down")
    rows = {
        "idle-down": idle_d,
        "idle-up": f("idle-up"),
        "sneak-right": [squash(x, 0.9) for x in walk],
        "run-right": [shift(x, 0, -(i % 2)) for i, x in enumerate(walk)],
        "grab-right": [shift(x, 1, 0) for x in idle_r],
        "laugh-right": [shift(x, 0, -(i % 2)) for i, x in enumerate(idle_r)],
        "hit": [shift(idle_d[0], 0, -1)] * cols,
        "poof": [fade(idle_d[0], 1 - (i + 1) / (cols + 1), i) for i in range(cols)],
    }
    sheet = build([rows[r] for r in SPIRIDUS_ROWS], cols, 16, 24)
    save(sheet, "enemy/spiridus.png", sheet={"frame": [16, 24], "mirrorLeft": True, "rows": SPIRIDUS_ROWS})


# ---------------------------------------------------------------- icons

def icons():
    fur = Image.open(os.path.join(ITEMS, "product.bear-fur.png")).convert("RGBA")
    save(grade(fur, sat=0.15, mul=(1.05, 1.07, 1.12), add=(10, 10, 12)), "product.wolf-pelt.png", ITEMS)
    tusk = Image.open(os.path.join(ITEMS, "product.boar-tusk.png")).convert("RGBA")
    a = arr(grade(tusk, sat=0.4, mul=(1.05, 1.05, 1.08)))
    # a slimmer, sharper fang: mirrored so it reads as a different thing
    save(img(a).transpose(Image.FLIP_LEFT_RIGHT), "product.wolf-fang.png", ITEMS)


if __name__ == "__main__":
    wolves()
    spiridus()
    icons()
    if made:
        json.dump(sorted(LISTED | set(made)), open(LISTING, "w"), indent=2)
    print(len(made), "placeholders:", ", ".join(made))
