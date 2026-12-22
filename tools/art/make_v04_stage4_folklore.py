"""PLACEHOLDER art for v0.4 stage 4 (folklore), until Gemini sheets 26-28 arrive (see docs/ASSETS.md).

- sprites/enemy/strigoi.png (24x32 frames): the hermit, cropped, deathly pale, rows as sheet 27.
- sprites/enemy/pricolici.png (48x32 frames): the wolf leader, bigger and nearly black, red eyes.
- sprites/enemy/strigoi-mayor.png (48x64 frames): the merchant at 1.5x, pale, a black coat and a tall hat.
- sprites/enemy/bat.png (16x16 frames): drawn from a pixel map (sleep, fly, dive, hit, dead).
- sprites/places/belfry-lamp.png, belfry-lamp-lit.png (+ .light.png) (16x32): the lantern post, shorter.
- sprites/places/church.png (96x128): a STAND-IN for the village branch's church (the abandoned house,
  bigger and grey, with a bell tower).
- items/tool.lantern.png, gear.lantern-blessed.png (sheet 26 "hand lantern"), item.garlic-braid.png,
  product.bone-dust.png, product.black-pelt.png, item.belltower-key.png: recoloured existing icons.

Rows are named as the coming sheets will name them, so the import is 1:1. Every image carries the 1 px
magenta marker at (0, 0) and is listed in public/assets/placeholders.json.

Usage: python3 tools/art/make_v04_stage4_folklore.py [--force]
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

STRIGOI_ROWS = ["idle-down", "idle-up", "idle-right", "glide-right", "glide-down", "attack-right", "recoil", "hit", "dust"]
PRICOLICI_ROWS = ["idle-right", "prowl-right", "lunge-right", "hit", "dead"]
MAYOR_ROWS = ["idle-down", "idle-up", "idle-right", "glide-right", "glide-down", "lunge-right", "lunge-down", "mist", "call", "tired", "hit", "calm", "fade"]
BAT_ROWS = ["sleep", "fly", "dive", "hit", "dead"]


def key(path):
    return os.path.relpath(path, ASSETS).replace(os.sep, "/")


def save(im, rel, folder=SPR, sheet=None, mark=True):
    path = os.path.join(folder, rel)
    # never over real art: a file that exists and is not listed as a placeholder stays (--force to redo)
    if os.path.exists(path) and key(path) not in LISTED and not FORCE:
        return
    im = im.copy()
    if mark:
        im.putpixel((0, 0), MARK)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path)
    made.append(key(path))
    if sheet:
        json.dump(sheet, open(path[:-4] + ".json", "w"), indent=2)


def load(rel, folder=SPR):
    return Image.open(os.path.join(folder, rel)).convert("RGBA")


def arr(im):
    return np.array(im).astype(np.float32)


def img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA").copy()


def grade(im, sat=1.0, mul=(1, 1, 1), add=(0, 0, 0)):
    a = arr(im)
    g = a[..., :3].mean(axis=2, keepdims=True)
    a[..., :3] = g + (a[..., :3] - g) * sat
    a[..., :3] = a[..., :3] * np.array(mul) + np.array(add)
    return img(a)


def alpha(im, k):
    a = arr(im)
    a[..., 3] *= k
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
    small = fr.resize((fr.width, max(1, round(fr.height * k))), Image.NEAREST)
    out = Image.new("RGBA", fr.size)
    out.paste(small, (0, fr.height - small.height), small)
    return out


def dissolve(fr, k, seed):
    a = np.array(fr)
    r = np.random.default_rng(seed)
    a[r.random(a.shape[:2]) > k, 3] = 0
    return Image.fromarray(a, "RGBA")


def fit(fr, w, h, scale=1.0):
    """A frame scaled by `scale`, bottom-centred on a w x h canvas."""
    if scale != 1.0:
        fr = fr.resize((round(fr.width * scale), round(fr.height * scale)), Image.NEAREST)
    out = Image.new("RGBA", (w, h))
    out.alpha_composite(fr, ((w - fr.width) // 2, h - fr.height)) if fr.width <= w and fr.height <= h else out.paste(fr.crop(((fr.width - w) // 2, fr.height - h, (fr.width + w) // 2, fr.height)), (0, 0))
    return out


def build(rows, cols, fw, fh):
    out = Image.new("RGBA", (cols * fw, len(rows) * fh))
    for r, row in enumerate(rows):
        for c, fr in enumerate(row[:cols]):
            out.alpha_composite(fr, (c * fw, r * fh))
    return out


def pale(im):
    """Deathly: grey-green, washed out."""
    return grade(im, sat=0.15, mul=(0.92, 1.0, 0.95), add=(38, 44, 40))


# ---------------------------------------------------------------- the strigoi

def strigoi():
    src = load("npc/hermit.png")
    meta = json.load(open(os.path.join(SPR, "npc/hermit.json")))
    cols = src.width // meta["frame"][0]
    f = lambda row: [pale(fit(x, 24, 32)) for x in frames(src, meta, row)]
    idle_d, idle_r, walk_r, walk_d = f("idle-down"), f("idle-right"), f("walk-right"), f("walk-down")
    rows = {
        "idle-down": idle_d,
        "idle-up": f("idle-up"),
        "idle-right": idle_r,
        # it glides: no step, a slow float up and down
        "glide-right": [shift(idle_r[0], 0, -(i % 2)) for i in range(cols)],
        "glide-down": [shift(idle_d[0], 0, -(i % 2)) for i in range(cols)],
        "attack-right": [shift(x, 2, -1) for x in idle_r],
        "recoil": [shift(grade(idle_d[0], mul=(0.8, 0.8, 0.85)), 0, 0)] * cols,
        "hit": [grade(idle_d[0], mul=(1.2, 1.1, 1.1))] * cols,
        "dust": [dissolve(grade(idle_d[0], sat=0, mul=(0.9, 0.88, 0.8)), 1 - (i + 1) / (cols + 1), i) for i in range(cols)],
    }
    del walk_r, walk_d
    sheet = build([rows[r] for r in STRIGOI_ROWS], cols, 24, 32)
    save(sheet, "enemy/strigoi.png", sheet={"frame": [24, 32], "mirrorLeft": True, "rows": STRIGOI_ROWS})


# ---------------------------------------------------------------- the pricolici

def pricolici():
    src = load("enemy/wolf-leader.png")
    meta = json.load(open(os.path.join(SPR, "enemy/wolf-leader.json")))
    cols = src.width // meta["frame"][0]

    def dark(fr):
        out = grade(fit(fr, 48, 32, 1.2), sat=0.1, mul=(0.38, 0.36, 0.4))
        a = np.array(out)
        # red eyes: the brightest pixels of the head (front third, upper half) glow
        h, w = a.shape[:2]
        head = a[: h // 2, w * 2 // 3:]
        lum = head[..., :3].astype(int).sum(axis=2) * (head[..., 3] > 0)
        if lum.max() > 0:
            ys, xs = np.unravel_index(np.argsort(lum, axis=None)[-2:], lum.shape)
            for y, x in zip(ys, xs):
                head[y, x] = (220, 40, 30, 255)
        return Image.fromarray(a, "RGBA")

    f = lambda row: [dark(x) for x in frames(src, meta, row)]
    rows = {"idle-right": f("idle-right"), "prowl-right": f("trot-right"), "lunge-right": f("leap-right"), "hit": f("hit"), "dead": f("dead")}
    sheet = build([rows[r] for r in PRICOLICI_ROWS], cols, 48, 32)
    save(sheet, "enemy/pricolici.png", sheet={"frame": [48, 32], "mirrorLeft": True, "rows": PRICOLICI_ROWS})


# ---------------------------------------------------------------- the Mayor Strigoi

def mayor_frame(fr):
    """The merchant at 1.5x on a 48x64 canvas, pale, his clothes black, a tall black hat."""
    body = fit(fr, 48, 64, 1.5)
    a = arr(body)
    rgb = a[..., :3]
    lum = rgb.mean(axis=2)
    m = a[..., 3] > 0
    # clothes (darker, saturated pixels) go black; skin goes pale
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    cloth = m & (lum < 150)
    rgb[cloth] = rgb[cloth] * 0.25 + 8
    skin = m & ~cloth
    g = lum[skin][:, None]
    rgb[skin] = g * 0.3 + np.array([150, 160, 152]) * 0.7
    a[..., :3] = rgb
    out = img(a).copy()
    ys = np.where(m.any(axis=1))[0]
    if len(ys):
        top = ys[0]
        xs = np.where(m[top + 2] if top + 2 < 64 else m[top])[0]
        if len(xs):
            cx = int(xs.mean())
            px = out.load()
            for y in range(max(0, top - 9), top + 1):
                for x in range(cx - 4, cx + 5):
                    px[x, y] = (24, 20, 26, 255)
            for x in range(cx - 7, cx + 8):
                px[x, top + 1] = (30, 26, 32, 255)
    del sat
    return out


def mayor():
    src = load("npc/merchant.png")
    meta = json.load(open(os.path.join(SPR, "npc/merchant.json")))
    cols = src.width // meta["frame"][0]
    f = lambda row: [mayor_frame(x) for x in frames(src, meta, row)]
    idle_d, idle_r = f("idle-down"), f("idle-right")
    coat = lambda fr: fr.resize((54, 64), Image.NEAREST).crop((3, 0, 51, 64))  # the coat spread wide
    rows = {
        "idle-down": idle_d,
        "idle-up": f("idle-up"),
        "idle-right": idle_r,
        "glide-right": [shift(idle_r[0], 0, -(i % 2)) for i in range(cols)],
        "glide-down": [shift(idle_d[0], 0, -(i % 2)) for i in range(cols)],
        "lunge-right": [shift(coat(x), 3, 0) for x in idle_r],
        "lunge-down": [coat(x) for x in idle_d],
        "mist": [alpha(grade(idle_d[0], sat=0, mul=(0.7, 0.72, 0.8), add=(60, 62, 70)), 0.35 - 0.05 * i) for i in range(cols)],
        "call": [shift(x, 0, -2) for x in idle_d],
        "tired": [squash(idle_d[0], 0.82)] * cols,
        "hit": [grade(idle_d[0], mul=(1.3, 1.2, 1.2))] * cols,
        "calm": [alpha(grade(idle_d[0], sat=0, mul=(0.75, 0.85, 1.0), add=(60, 70, 90)), 0.7)] * cols,
        "fade": [alpha(grade(idle_d[0], sat=0, mul=(0.75, 0.85, 1.0), add=(60, 70, 90)), 0.6 - 0.15 * i) for i in range(cols)],
    }
    sheet = build([rows[r] for r in MAYOR_ROWS], cols, 48, 64)
    save(sheet, "enemy/strigoi-mayor.png", sheet={"frame": [48, 64], "mirrorLeft": True, "rows": MAYOR_ROWS})


# ---------------------------------------------------------------- the bat

BAT_PAL = {"b": (40, 30, 42, 255), "w": (70, 54, 72, 255), "e": (220, 60, 50, 255)}
BAT_UP = [
    "................",
    "..w..........w..",
    "..ww........ww..",
    "..www..bb..www..",
    "...wwwbbbbwww...",
    "....wwbebebw....",
    ".....bbbbbb.....",
    "......bbbb......",
    ".......bb.......",
]
BAT_DOWN = [
    "................",
    "................",
    "................",
    ".......bb.......",
    "......bbbb......",
    "...wwbebebww....",
    "..wwwwbbbbwwww..",
    ".ww...bbbb...ww.",
    ".w.....bb.....w.",
]
BAT_HANG = [
    ".......bb.......",
    ".......bb.......",
    "......wbbw......",
    ".....wwbbww.....",
    ".....wbbbbw.....",
    ".....wbbbbw.....",
    "......bebe......",
    ".......bb.......",
]


def bat_frame(rows, dy=4):
    out = Image.new("RGBA", (16, 16))
    px = out.load()
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            if c in BAT_PAL and 0 <= y + dy < 16:
                px[x, y + dy] = BAT_PAL[c]
    return out


def bat():
    up, down = bat_frame(BAT_UP), bat_frame(BAT_DOWN)
    hang = bat_frame(BAT_HANG, 0)
    dive = [shift(down, 0, 2), shift(down, 0, 3), shift(up, 0, 2), shift(down, 0, 3)]
    rows = {
        "sleep": [hang] * 4,
        "fly": [up, down, up, down],
        "dive": dive,
        "hit": [grade(down, mul=(2.2, 2.0, 2.0))] * 4,
        "dead": [shift(down.transpose(Image.FLIP_TOP_BOTTOM), 0, 4), dissolve(shift(down.transpose(Image.FLIP_TOP_BOTTOM), 0, 4), 0.6, 1), dissolve(shift(down.transpose(Image.FLIP_TOP_BOTTOM), 0, 4), 0.3, 2), Image.new("RGBA", (16, 16))],
    }
    sheet = build([rows[r] for r in BAT_ROWS], 4, 16, 16)
    save(sheet, "enemy/bat.png", sheet={"frame": [16, 16], "mirrorLeft": True, "rows": BAT_ROWS})


# ---------------------------------------------------------------- lamps and the church

def lamps():
    post = load("decor/lantern-post.png")
    glow = load("decor/lantern-post.light.png")
    short = lambda im: fit(im.resize((11, 32), Image.NEAREST), 16, 32)
    lit = grade(short(post), mul=(0.85, 0.85, 0.9))
    save(lit, "places/belfry-lamp-lit.png")
    # a glow layer carries no marker (it would glow magenta); it is listed with its sprite
    save(short(glow), "places/belfry-lamp-lit.light.png", mark=False)
    # unlit: the glass dark
    a = arr(lit)
    warm = (a[..., 0] > 150) & (a[..., 0] > a[..., 2] + 40) & (a[..., 3] > 0)
    a[warm, :3] = a[warm, :3] * 0.25 + np.array([20, 20, 26])
    save(img(a), "places/belfry-lamp.png")


def church():
    house = load("places/house-abandoned.png")
    body = grade(house.resize((96, 96), Image.NEAREST), sat=0.25, mul=(0.85, 0.85, 0.9))
    out = Image.new("RGBA", (96, 128))
    out.alpha_composite(body, (0, 32))
    px = out.load()
    stone, dark, roof = (128, 124, 120, 255), (74, 70, 70, 255), (70, 58, 54, 255)
    # the bell tower over the middle: walls, a dark opening with the bell, a pointed roof and a cross
    for y in range(18, 60):
        for x in range(38, 58):
            px[x, y] = dark if (x in (38, 57) or y == 59) else stone
    for y in range(28, 40):
        for x in range(43, 53):
            px[x, y] = (24, 22, 26, 255)
    for y in range(31, 37):
        for x in range(46, 50):
            px[x, y] = (176, 140, 60, 255)
    for i in range(12):
        for x in range(36 + i, 60 - i):
            px[x, 17 - i] = roof
    for y in range(0, 7):
        px[47, y] = px[48, y] = (60, 52, 44, 255)
    for x in range(44, 52):
        px[x, 2] = (60, 52, 44, 255)
    save(out, "places/church.png")


# ---------------------------------------------------------------- icons

def icons():
    lantern = load("place.lantern-small.png", ITEMS)
    save(lantern, "tool.lantern.png", ITEMS)
    save(grade(lantern, sat=1.1, mul=(1.15, 1.05, 0.7), add=(20, 16, 0)), "gear.lantern-blessed.png", ITEMS)
    garlic = load("crop.garlic.png", ITEMS)
    small = garlic.resize((10, 10), Image.NEAREST)
    braid = Image.new("RGBA", (16, 16))
    for i, (x, y) in enumerate(((3, 0), (6, 3), (3, 6))):
        braid.alpha_composite(small, (x, y))
    for y in range(0, 16):
        braid.putpixel((8, y), (150, 120, 70, 255)) if braid.getpixel((8, y))[3] == 0 else None
    save(braid, "item.garlic-braid.png", ITEMS)
    stone = load("item.stone.png", ITEMS)
    save(grade(stone, sat=0.1, mul=(1.25, 1.22, 1.12), add=(40, 38, 30)), "product.bone-dust.png", ITEMS)
    pelt = load("product.wolf-pelt.png", ITEMS)
    save(grade(pelt, sat=0.1, mul=(0.35, 0.33, 0.38)), "product.black-pelt.png", ITEMS)
    k = load("item.key-old.png", ITEMS)
    save(grade(k, sat=0.6, mul=(1.1, 0.95, 0.6), add=(10, 6, 0)).transpose(Image.FLIP_LEFT_RIGHT), "item.belltower-key.png", ITEMS)


if __name__ == "__main__":
    strigoi()
    pricolici()
    mayor()
    bat()
    lamps()
    # church(): the stand-in church is not made any more; the village's object.church (places/../village/church) is used
    icons()
    if made:
        json.dump(sorted(LISTED | set(made)), open(LISTING, "w"), indent=2)
    print(len(made), "placeholders:", ", ".join(made))
