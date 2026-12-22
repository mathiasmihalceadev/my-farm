"""PLACEHOLDER icons for v0.4 stage 6 (the heart of the Codru), until stage 5 brings the moonstone and an
icon for the blessed candle is drawn (see docs/ASSETS.md). Muma Pădurii is real art (sheet 32) and the iele
and their ring an interim import of sheet 27 (marked as placeholders: the art branch's import wins), both
by tools/art/gemini/import_v04_old_forest.py.

- items/item.moonstone.png (only if stage 5 has not made it), item.candle-blessed.png (the candle with
  a golden flame and halo), page.heart-mist.png, page.heart-bargain.png, page.muma.png (the torn page of
  page.leaving: real art, not listed).

Every placeholder carries the 1 px magenta marker at (0, 0) and is listed in public/assets/placeholders.json.

Usage: python3 tools/art/make_v04_stage6_placeholders.py [--force]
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
SPR = os.path.join(ASSETS, "sprites")
ITEMS = os.path.join(ASSETS, "items")
MARK = (255, 0, 255, 255)
LISTING = os.path.join(ASSETS, "placeholders.json")
LISTED = set(json.load(open(LISTING))) if os.path.exists(LISTING) else set()
FORCE = "--force" in sys.argv
made = []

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
    if mark:
        made.append(key(path))
    if sheet:
        with open(path[:-4] + ".json", "w") as fh:
            json.dump(sheet, fh, indent=2)
            fh.write("\n")


def load(rel, folder=SPR):
    return Image.open(os.path.join(folder, rel)).convert("RGBA")


def arr(im):
    return np.array(im).astype(np.float32)


def img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA").copy()


def grade(im, sat=1.0, mul=(1, 1, 1), add=(0, 0, 0), alpha=1.0):
    a = arr(im)
    g = a[..., :3].mean(axis=2, keepdims=True)
    a[..., :3] = g + (a[..., :3] - g) * sat
    a[..., :3] = a[..., :3] * np.array(mul) + np.array(add)
    a[..., 3] *= alpha
    return img(a)


def icons():
    candle = load("item.candle.png", ITEMS)
    a = arr(candle)
    halo = np.zeros_like(a)
    yy, xx = np.mgrid[0:16, 0:16]
    d = np.hypot(xx - 8, yy - 4)
    halo[..., 0], halo[..., 1], halo[..., 2] = 255, 226, 120
    halo[..., 3] = np.clip((6 - d) / 6, 0, 1) * 150
    out = img(halo)
    out.alpha_composite(grade(candle, sat=1.1, mul=(1.05, 1.0, 0.8), add=(18, 14, 0)))
    save(out, "item.candle-blessed.png", ITEMS)
    # a pale moonstone: drawn (only if stage 5 has not made the real one)
    m = np.zeros((16, 16, 4), np.float32)
    dd = np.hypot((xx - 7.5) / 5.5, (yy - 8.5) / 4.6)
    inside = dd <= 1
    shade = np.clip(1.15 - dd * 0.5 - (yy - 8) * 0.03, 0, 1.2)
    m[..., 0] = 170 + 70 * shade
    m[..., 1] = 185 + 60 * shade
    m[..., 2] = 215 + 40 * shade
    m[..., 3] = np.where(inside, 255, 0)
    edge = inside & (dd > 0.82)
    m[edge, :3] = (80, 86, 120)
    m[(np.hypot(xx - 6, yy - 6.5) < 1.3), :3] = (255, 255, 255)
    save(img(m), "item.moonstone.png", ITEMS)
    # the pages: the same torn page as the others (real art)
    for p in ("heart-mist", "heart-bargain", "muma"):
        dst = os.path.join(ITEMS, f"page.{p}.png")
        if not os.path.exists(dst) or FORCE:
            shutil.copyfile(os.path.join(ITEMS, "page.leaving.png"), dst)


if __name__ == "__main__":
    icons()
    if made:
        with open(LISTING, "w") as fh:
            json.dump(sorted(LISTED | set(made)), fh, indent=2)
            fh.write("\n")
    print(len(made), "placeholders:", ", ".join(made))
