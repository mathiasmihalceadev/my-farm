"""PLACEHOLDER art for v0.4 stage 4 (the abandoned village), until Gemini sheet 26 (see docs/ASSETS.md).

Everything is built from art the game already has (the abandoned house, the log hut of the sheepfold, the
picket fence, the street lantern, the beech table, the well, the haystack, the torn page) recoloured,
cut and recombined, or drawn with a few shapes. Names and sizes are the ones sheet 26 will deliver, so
the import replaces them 1:1. Each image carries the project's 1 px magenta marker at (0, 0) and is
listed in public/assets/placeholders.json.

Usage: python3 tools/art/make_v04_stage4_village.py [--force]
Files that exist and are not listed in placeholders.json (real art) are left alone unless --force.
"""
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "public", "assets")
MARK = (255, 0, 255, 255)
LISTING = os.path.join(ASSETS, "placeholders.json")
LISTED = set(json.load(open(LISTING))) if os.path.exists(LISTING) else set()
FORCE = "--force" in sys.argv
made = []


def load(rel):
    return Image.open(os.path.join(ASSETS, rel)).convert("RGBA")


def save(img, rel):
    path = os.path.join(ASSETS, rel)
    # never over real art: a file that exists and is not listed as a placeholder stays (--force to redo)
    if os.path.exists(path) and rel not in LISTED and not FORCE:
        print("kept real art:", rel)
        return False
    img = img.copy()
    img.putpixel((0, 0), MARK)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    made.append(rel)
    return True


def arr(img):
    return np.array(img).astype(np.float32)


def img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")


def lum(a):
    return 0.3 * a[..., 0] + 0.59 * a[..., 1] + 0.11 * a[..., 2]


def sat(a):
    return a[..., :3].max(axis=2) - a[..., :3].min(axis=2)


def tint(a, mask, rgb, keep=0.0):
    """Recolours the masked pixels to `rgb`, keeping their shading (luminance)."""
    l = lum(a) / 160.0
    for c in range(3):
        a[..., c] = np.where(mask, a[..., c] * keep + rgb[c] * l * (1 - keep), a[..., c])
    return a


def darken(a, f):
    a[..., :3] *= f
    return a


# ------------------------------------------------------------------ houses (from the abandoned house)

HOUSE = "sprites/places/house-abandoned.png"


def walls_mask(a):
    """The whitewashed walls: bright, unsaturated pixels below the eaves."""
    y = np.arange(a.shape[0])[:, None]
    return (a[..., 3] > 0) & (lum(a) > 150) & (sat(a) < 40) & (y > 26)


def house_porch():
    """The house with a porch (prispă): wooden posts and a beam along its front."""
    im = load(HOUSE)
    d = ImageDraw.Draw(im)
    beam = (96, 62, 34, 255)
    post = (120, 80, 44, 255)
    d.rectangle([4, 36, 59, 37], fill=beam)
    for x in (6, 22, 40, 56):
        d.rectangle([x, 38, x + 1, 58], fill=post)
        d.point((x, 38), fill=(150, 104, 60, 255))
    # the porch floor: planks along the bottom
    d.rectangle([3, 58, 60, 60], fill=(110, 76, 44, 255))
    d.line([3, 58, 60, 58], fill=(140, 98, 58, 255))
    return im


def house_blue_door():
    """A narrower house (48 wide), walls washed blue, its door painted blue."""
    a = arr(load(HOUSE))
    # squeeze: keep the left 24 and right 24 columns
    a = np.concatenate([a[:, :24], a[:, 40:]], axis=1)
    a = tint(a, walls_mask(a), (150, 178, 214), keep=0.25)
    # the door (dark brown on the left of the front) turns blue
    y = np.arange(a.shape[0])[:, None]
    x = np.arange(a.shape[1])[None, :]
    door = (a[..., 3] > 0) & (x >= 10) & (x <= 22) & (y >= 38) & (y <= 58) & (lum(a) < 110) & (a[..., 0] > a[..., 2])
    a = tint(a, door, (50, 90, 170))
    return img(a)


def house_caved():
    """The house whose roof caved in: a dark hole and broken rafters across the roof, darker walls."""
    im = load(HOUSE)
    a = arr(im)
    a = tint(a, walls_mask(a), (176, 168, 150), keep=0.5)
    im = img(a)
    d = ImageDraw.Draw(im)
    d.polygon([(18, 10), (44, 8), (50, 22), (30, 27), (14, 22)], fill=(30, 22, 18, 255))
    for x0, y0, x1, y1 in ((16, 12, 46, 24), (20, 22, 42, 9), (30, 8, 33, 27)):
        d.line([x0, y0, x1, y1], fill=(110, 74, 40, 255), width=1)
    # rubble at its foot
    for x, y in ((8, 60), (12, 61), (50, 60), (54, 61), (47, 61)):
        d.point((x, y), fill=(120, 110, 100, 255))
    return im


def house_mayor():
    """The mayor's house: wider (96) and taller (80), with a porch and a chimney."""
    a = arr(load(HOUSE))
    wide = np.concatenate([a[:, :32], a[:, 16:48], a[:, 32:]], axis=1)  # 96 x 64
    roof, wall = wide[:28], wide[28:]
    roof = np.repeat(roof, 3, axis=0)[::2][:42]  # the roof stretched to 42 rows
    body = np.concatenate([roof, wall], axis=0)  # 78 rows
    out = np.zeros((80, 96, 4), np.float32)
    out[80 - body.shape[0]:] = body
    out = tint(out, walls_mask(out), (238, 232, 214), keep=0.4)
    im = img(out)
    d = ImageDraw.Draw(im)
    # chimney
    d.rectangle([66, 2, 71, 14], fill=(150, 80, 60, 255))
    d.rectangle([65, 2, 72, 3], fill=(120, 64, 50, 255))
    # porch
    d.rectangle([4, 50, 91, 51], fill=(96, 62, 34, 255))
    for x in (6, 28, 50, 72, 89):
        d.rectangle([x, 52, x + 1, 75], fill=(120, 80, 44, 255))
    d.rectangle([3, 75, 92, 77], fill=(110, 76, 44, 255))
    return im


# ------------------------------------------------------------------ the church (from the sheepfold's log hut)


def church():
    """A wooden church of the Carpathians: log walls, a tall shingled roof and a slender bell tower with a cross."""
    W, H = 96, 128
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    hut = load("sprites/places/stana.png").crop((0, 0, 80, 80))
    logs = hut.crop((6, 44, 74, 78)).resize((80, 40), Image.NEAREST)  # log wall with its door
    shingles = hut.crop((4, 4, 76, 30))
    im.alpha_composite(logs, (8, 88))
    d = ImageDraw.Draw(im)
    # nave roof: a steep shingled roof over the walls
    roof = shingles.resize((92, 30), Image.NEAREST)
    mask = Image.new("L", (92, 30), 0)
    ImageDraw.Draw(mask).polygon([(0, 29), (14, 0), (78, 0), (91, 29)], fill=255)
    im.paste(roof, (2, 60), mask)
    d.line([(2, 89), (93, 89)], fill=(70, 44, 26, 255))
    # the tower rising from the roof: planks, a belfry with arches, a tall spire
    plank = (122, 84, 50, 255)
    dark = (78, 52, 32, 255)
    d.rectangle([38, 34, 57, 66], fill=plank)
    for x in range(39, 57, 3):
        d.line([(x, 34), (x, 66)], fill=(104, 70, 42, 255))
    d.rectangle([36, 26, 59, 34], fill=(140, 98, 58, 255))  # belfry
    for x in (39, 46, 53):
        d.rectangle([x, 28, x + 3, 33], fill=(36, 26, 20, 255))
    d.point((47, 31), fill=(200, 170, 70, 255))  # the bell
    d.point((48, 31), fill=(170, 140, 60, 255))
    d.polygon([(34, 26), (47, 0 + 8), (48, 8), (61, 26)], fill=(96, 64, 40, 255))  # spire
    for y in range(10, 26, 3):
        w = (y - 8) * 13 // 18
        d.line([(47 - w, y), (48 + w, y)], fill=(76, 50, 32, 255))
    # the cross on top
    d.line([(47, 0 + 1), (47, 8)], fill=(210, 190, 120, 255))
    d.line([(45, 3), (49, 3)], fill=(210, 190, 120, 255))
    # door and windows on the logs
    d.rectangle([43, 104, 52, 127], fill=dark)
    d.rectangle([44, 105, 51, 127], fill=(54, 36, 24, 255))
    for x in (20, 70):
        d.rectangle([x, 104, x + 4, 110], fill=(40, 30, 26, 255))
    return im


# ------------------------------------------------------------------ the cemetery


def cross(stone):
    im = Image.new("RGBA", (16, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if stone:
        c, hi, lo = (150, 148, 140, 255), (186, 184, 176, 255), (104, 102, 98, 255)
        d.rectangle([6, 8, 9, 30], fill=c)
        d.rectangle([2, 12, 13, 15], fill=c)
        d.line([(6, 8), (6, 30)], fill=hi)
        d.line([(2, 12), (13, 12)], fill=hi)
        d.line([(9, 16), (9, 30)], fill=lo)
        d.rectangle([4, 29, 11, 31], fill=lo)
        # moss
        for p in ((7, 24), (8, 27), (3, 14)):
            d.point(p, fill=(90, 120, 60, 255))
    else:
        c, hi, lo = (112, 76, 44, 255), (146, 104, 62, 255), (80, 52, 30, 255)
        d.rectangle([7, 7, 8, 31], fill=c)
        d.rectangle([3, 12, 12, 13], fill=c)
        d.line([(7, 7), (7, 31)], fill=hi)
        d.line([(3, 12), (12, 12)], fill=hi)
        # the little roof over it, like a troiță
        d.line([(4, 8), (8, 4), (11, 8)], fill=lo)
        d.line([(5, 8), (8, 5), (10, 8)], fill=lo)
        # an embroidered towel hanging from the arm
        d.rectangle([11, 14, 12, 19], fill=(220, 214, 200, 255))
        d.point((11, 16), fill=(180, 50, 40, 255))
    return im


def mound(open_):
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if open_:
        d.ellipse([1, 2, 14, 15], fill=(96, 70, 44, 255))
        d.rectangle([4, 4, 11, 13], fill=(30, 22, 16, 255))
        d.line([(4, 4), (11, 4)], fill=(60, 42, 28, 255))
        for p in ((1, 8), (14, 9), (2, 13)):
            d.point(p, fill=(120, 90, 58, 255))
    else:
        d.ellipse([2, 3, 13, 14], fill=(104, 80, 52, 255))
        d.ellipse([3, 4, 12, 10], fill=(124, 98, 66, 255))
        for p in ((4, 12), (7, 13), (10, 12), (5, 6), (11, 9)):
            d.point(p, fill=(84, 118, 58, 255))
    return im


def cemetery_fence():
    """The picket fence, weathered grey-brown (16 connection frames, like the picket fence)."""
    a = arr(load("sprites/fence-picket-auto.png"))
    m = a[..., 3] > 0
    a = tint(a, m, (118, 108, 96), keep=0.2)
    return img(a)


def cemetery_gate():
    """A roofed gate in the cemetery fence: two posts, a small shingled roof, the way open."""
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    post = (100, 90, 80, 255)
    d.rectangle([1, 8, 3, 31], fill=post)
    d.rectangle([28, 8, 30, 31], fill=post)
    d.polygon([(0, 9), (16, 1), (31, 9)], fill=(84, 60, 40, 255))
    d.line([(0, 9), (31, 9)], fill=(60, 42, 28, 255))
    d.line([(14, 3), (14, 7)], fill=(200, 180, 120, 255))
    d.line([(12, 5), (16, 5)], fill=(200, 180, 120, 255))
    return im


# ------------------------------------------------------------------ the street


def street_lamp():
    """The street lantern, rusted and dark (unlit)."""
    a = arr(load("sprites/decor/lantern-street.png"))
    m = a[..., 3] > 0
    bright = m & (lum(a) > 150)
    a = tint(a, m & ~bright, (92, 70, 56), keep=0.3)
    a = tint(a, bright, (70, 76, 80))  # the glass: dark, no flame
    return img(a)


def table_laid():
    """The beech table with a cloth, bowls, a jug and bread: a meal set out and never eaten."""
    t = load("sprites/decor/table-beech.png")
    bbox = t.getbbox()
    top = max(0, bbox[3] - 24)
    im = t.crop((0, top, 32, top + 24))
    d = ImageDraw.Draw(im)
    d.rectangle([4, 3, 27, 9], fill=(230, 224, 210, 255))  # cloth
    d.line([(4, 9), (27, 9)], fill=(190, 60, 50, 255))  # its red border
    for x in (7, 20):
        d.ellipse([x, 4, x + 4, 7], fill=(170, 120, 70, 255))  # bowls
        d.point((x + 2, 5), fill=(90, 60, 40, 255))
    d.rectangle([14, 1, 16, 6], fill=(150, 80, 50, 255))  # jug
    d.ellipse([24, 3, 27, 6], fill=(196, 150, 80, 255))  # bread
    return im


def well_sweep():
    """The well with its sweep (cumpănă), narrowed to 32 wide: stone ring, post and beam, bucket."""
    w = load("sprites/well.png")
    ring = w.crop((32, 36, 60, 64))  # the stone ring with its bucket
    im = Image.new("RGBA", (32, 64), (0, 0, 0, 0))
    im.alpha_composite(ring, (4, 36))
    d = ImageDraw.Draw(im)
    wood, dark = (120, 82, 46, 255), (86, 58, 32, 255)
    d.rectangle([2, 14, 3, 63], fill=wood)  # the fork post
    d.line([(1, 14), (4, 14)], fill=dark)
    d.line([(0, 2), (31, 26)], fill=wood)  # the beam
    d.line([(0, 3), (31, 27)], fill=dark)
    d.rectangle([0, 0, 3, 4], fill=(100, 96, 90, 255))  # counterweight stone
    d.line([(28, 25), (28, 40)], fill=(70, 50, 30, 255))  # the pole down to the bucket
    return im


def hay_cart():
    """A farm cart with old hay on it."""
    im = Image.new("RGBA", (48, 40), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    hay = load("sprites/haystack.png").resize((36, 26), Image.NEAREST)
    a = arr(hay)
    a = tint(a, a[..., 3] > 0, (170, 150, 90), keep=0.5)  # weathered grey-yellow
    im.alpha_composite(img(a), (6, 2))
    d.rectangle([3, 24, 44, 29], fill=(120, 82, 46, 255))
    d.line([(3, 24), (44, 24)], fill=(150, 108, 64, 255))
    d.line([(44, 27), (47, 31)], fill=(100, 68, 38, 255))  # shaft
    for cx in (12, 36):
        d.ellipse([cx - 6, 27, cx + 6, 39], outline=(70, 46, 26, 255), width=2)
        d.point((cx, 33), fill=(70, 46, 26, 255))
        d.line([(cx, 28), (cx, 38)], fill=(90, 60, 34, 255))
        d.line([(cx - 5, 33), (cx + 5, 33)], fill=(90, 60, 34, 255))
    return im


def dog_house():
    """An empty dog house, its chain lying in the grass."""
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([5, 14, 26, 30], fill=(124, 86, 50, 255))
    for y in range(16, 30, 3):
        d.line([(5, y), (26, y)], fill=(100, 68, 40, 255))
    d.polygon([(2, 15), (16, 4), (29, 15)], fill=(86, 60, 40, 255))
    d.line([(2, 15), (16, 4), (29, 15)], fill=(64, 44, 30, 255))
    d.ellipse([11, 19, 20, 31], fill=(28, 20, 16, 255))
    for x in range(20, 31, 2):
        d.point((x, 30 - (x - 20) // 4), fill=(150, 150, 156, 255))
    return im


# ------------------------------------------------------------------ item icons (16 x 16)

LETTER_TINTS = {
    "teacher": (226, 214, 180),
    "smith": (200, 186, 160),
    "widow": (214, 206, 196),
    "child": (236, 222, 170),
    "miller": (230, 226, 210),
    "shepherd": (206, 190, 150),
    "bride": (240, 230, 226),
}


def letter(rgb, seal):
    """A folded letter with a wax seal, from the torn journal page's paper."""
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    edge = tuple(int(c * 0.7) for c in rgb) + (255,)
    d.rectangle([1, 4, 14, 13], fill=rgb + (255,), outline=edge)
    d.line([(1, 4), (8, 9), (14, 4)], fill=edge)
    d.ellipse([6, 8, 9, 11], fill=seal + (255,))
    return im


def rag_doll():
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse([5, 1, 10, 6], fill=(232, 210, 180, 255))
    d.polygon([(4, 15), (7, 6), (9, 6), (12, 15)], fill=(190, 60, 50, 255))
    d.line([(4, 9), (12, 9)], fill=(232, 210, 180, 255))
    d.line([(5, 2), (10, 2)], fill=(120, 80, 40, 255))
    d.point((6, 3), fill=(40, 30, 30, 255))
    d.point((9, 3), fill=(40, 30, 30, 255))
    return im


def towel():
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([4, 1, 11, 14], fill=(236, 230, 214, 255))
    for y in (3, 12):
        d.line([(4, y), (11, y)], fill=(190, 40, 40, 255))
    for x in range(5, 11, 2):
        d.point((x, 7), fill=(30, 30, 30, 255))
        d.point((x + 1, 8), fill=(190, 40, 40, 255))
    d.line([(4, 15), (11, 15)], fill=(220, 210, 190, 255))
    return im


def flute():
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.line([(2, 13), (13, 2)], fill=(176, 128, 72, 255), width=2)
    for i in range(4):
        d.point((5 + i * 2, 10 - i * 2), fill=(70, 46, 26, 255))
    d.point((2, 13), fill=(120, 84, 46, 255))
    return im


def page_icon():
    return load("items/page.lost.png")


if __name__ == "__main__":
    V = "sprites/village/"
    save(church(), V + "church.png")
    save(house_porch(), V + "house-porch.png")
    save(house_blue_door(), V + "house-blue-door.png")
    save(house_caved(), V + "house-caved.png")
    save(house_mayor(), V + "house-mayor.png")
    save(cross(False), V + "grave-cross-wood.png")
    save(cross(True), V + "grave-cross-stone.png")
    save(mound(False), V + "grave-mound.png")
    save(mound(True), V + "grave-open.png")
    save(cemetery_fence(), V + "cemetery-fence.png")
    save(cemetery_gate(), V + "cemetery-gate.png")
    save(well_sweep(), V + "well-sweep.png")
    save(street_lamp(), V + "street-lamp.png")
    save(table_laid(), V + "table-laid.png")
    save(hay_cart(), V + "hay-cart.png")
    save(dog_house(), V + "dog-house.png")
    seals = [(170, 40, 40), (60, 60, 140), (40, 40, 40), (200, 120, 40), (140, 40, 120), (60, 110, 50), (200, 60, 90)]
    for (name, rgb), seal in zip(LETTER_TINTS.items(), seals):
        save(letter(rgb, seal), f"items/letter.{name}.png")
    save(rag_doll(), "items/item.rag-doll.png")
    save(towel(), "items/item.towel-embroidered.png")
    save(flute(), "items/item.flute.png")
    for p in ("swamp-key", "village-night", "mayor"):
        save(page_icon(), f"items/page.{p}.png")
    if made:
        json.dump(sorted(LISTED | set(made)), open(LISTING, "w"), indent=2)
        open(LISTING, "a").write("\n")
    print(len(made), "placeholders")
