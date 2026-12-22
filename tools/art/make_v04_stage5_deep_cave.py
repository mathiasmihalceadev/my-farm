"""PLACEHOLDER art for v0.4 stage 5 (the deep cave): what Gemini sheets 29 and 30 did not draw.

- items/item.moonstone.png: a pale, smooth stone with a blue sheen (drawn).
- items/item.rope.png: a coil of silk rope (drawn).
The journal pages of chapter 4 (items/page.deep-cave, page.miners, page.valva) are copies of the real
page icon (items/page.leaving.png), not placeholders, like every other page.

Every placeholder carries the 1 px magenta marker at (0, 0) and is listed in public/assets/placeholders.json.

Usage: python3 tools/art/make_v04_stage5_deep_cave.py [--force]
Files that exist and are not listed in placeholders.json (real art) are left alone unless --force.
"""
import json
import os
import shutil
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "public", "assets")
ITEMS = os.path.join(ASSETS, "items")
MARK = (255, 0, 255, 255)
LISTING = os.path.join(ASSETS, "placeholders.json")
LISTED = set(json.load(open(LISTING))) if os.path.exists(LISTING) else set()
FORCE = "--force" in sys.argv
OUTLINE = (38, 24, 18)
made = []


def key(path):
    return os.path.relpath(path, ASSETS).replace(os.sep, "/")


def save(arr, rel):
    path = os.path.join(ITEMS, rel)
    if os.path.exists(path) and key(path) not in LISTED and not FORCE:
        return
    im = Image.fromarray(arr, "RGBA")
    im.putpixel((0, 0), MARK)
    im.save(path)
    made.append(key(path))


def moonstone():
    out = np.zeros((16, 16, 4), np.uint8)
    yy, xx = np.mgrid[0:16, 0:16]
    d = ((xx - 7.5) / 5.6) ** 2 + ((yy - 8.5) / 4.6) ** 2
    inside = d <= 1
    edge = inside & (d > .72)
    light = np.clip(1 - np.hypot(xx - 6, yy - 6.5) / 6.5, 0, 1)
    base = np.array([150, 168, 205]) + light[..., None] * np.array([95, 82, 48])
    out[inside, :3] = np.clip(base[inside], 0, 255)
    out[edge, :3] = (96, 104, 148)
    out[inside, 3] = 255
    # the moon's sheen: a pale crescent of light inside
    sheen = inside & (np.hypot(xx - 7, yy - 8) < 3.2) & (np.hypot(xx - 8.3, yy - 7.2) >= 2.6)
    out[sheen, :3] = (236, 244, 255)
    # outline below and right
    a = out[..., 3] > 0
    p = np.pad(a, 1)
    ring = ~a & (p[:-2, 1:-1] | p[1:-1, :-2])
    out[ring] = (*OUTLINE, 255)
    return out


def rope():
    out = np.zeros((16, 16, 4), np.uint8)
    yy, xx = np.mgrid[0:16, 0:16]
    for r0, shade in ((5.6, 0), (3.6, 1), (1.6, 2)):
        ring = np.abs(np.hypot((xx - 7.5) * 1.0, (yy - 8) * 1.25) - r0) < .85
        col = np.array([(226, 222, 206), (204, 198, 178), (182, 174, 150)][shade])
        out[ring, :3] = col
        out[ring, 3] = 255
    # the loose end
    for i in range(4):
        out[12 + i // 2, 11 + i, :3] = (204, 198, 178)
        out[12 + i // 2, 11 + i, 3] = 255
    a = out[..., 3] > 0
    p = np.pad(a, 1)
    ring = ~a & (p[:-2, 1:-1] | p[1:-1, :-2])
    out[ring] = (*OUTLINE, 255)
    return out


if __name__ == "__main__":
    save(moonstone(), "item.moonstone.png")
    save(rope(), "item.rope.png")
    for page in ("deep-cave", "miners", "valva"):
        dst = os.path.join(ITEMS, f"page.{page}.png")
        if not os.path.exists(dst) or FORCE:
            shutil.copyfile(os.path.join(ITEMS, "page.leaving.png"), dst)
    listed = sorted(LISTED | set(made))
    json.dump(listed, open(LISTING, "w"), indent=2)
    open(LISTING, "a").write("\n")
    print("placeholders:", *made)
