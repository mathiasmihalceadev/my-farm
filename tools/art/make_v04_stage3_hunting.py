"""PLACEHOLDER art for v0.4 stage 3 (hunting), until Gemini sheet 25 and the hunting icons arrive.

- Item icons (16x16): venison, hare meat, deer hide, hare pelt, antlers, venison stew, roast hare,
  recoloured or recombined from existing icons. Each carries the 1 px magenta marker at (0, 0) and is
  listed in public/assets/placeholders.json.
- The roe deer sheet gets two rows appended, `hit` (a red flash on the walking frames) and `ko`
  (the grazing frame lying flat), after its existing rows (nothing moves). deer.png is real art, so it
  is not listed as a placeholder: the marker sits at the first pixel of the `hit` row instead, and
  the import of sheet 25 replaces both rows.

Usage: python3 tools/art/make_v04_stage3_hunting.py [--force]
Files that exist and are not listed in placeholders.json (real art) are left alone unless --force.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "public", "assets")
ITEMS = os.path.join(ASSETS, "items")
WILD = os.path.join(ASSETS, "sprites", "wild")
MARK = (255, 0, 255, 255)
LISTING = os.path.join(ASSETS, "placeholders.json")
LISTED = list(json.load(open(LISTING))) if os.path.exists(LISTING) else []
FORCE = "--force" in sys.argv
made = []


def icon(name):
    return Image.open(os.path.join(ITEMS, f"{name}.png")).convert("RGBA")


def arr(im):
    return np.array(im).astype(np.float32)


def img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")


def grade(im, sat=1.0, mul=(1, 1, 1), add=(0, 0, 0)):
    """Desaturate towards grey by `sat`, then scale and shift the channels."""
    a = arr(im)
    g = a[..., :3].mean(axis=2, keepdims=True)
    a[..., :3] = g + (a[..., :3] - g) * sat
    a[..., :3] = a[..., :3] * np.array(mul) + np.array(add)
    return img(a)


def save_icon(im, item):
    path = os.path.join(ITEMS, f"{item}.png")
    key = f"items/{item}.png"
    if os.path.exists(path) and key not in LISTED and not FORCE:
        return
    im = im.copy()
    im.putpixel((0, 0), MARK)
    im.save(path)
    made.append(key)


def shrink(im, s):
    """Scale about the bottom centre of a 16x16 icon (nearest, pixel art)."""
    small = im.resize((max(1, round(16 * s)), max(1, round(16 * s))), Image.NEAREST)
    out = Image.new("RGBA", (16, 16))
    out.alpha_composite(small, ((16 - small.width) // 2, 16 - small.height))
    return out


def icons():
    meat = icon("food.boar-meat")
    save_icon(grade(meat, 0.9, (0.78, 0.62, 0.6), (6, 0, 0)), "food.venison")
    save_icon(shrink(grade(meat, 0.8, (1.05, 0.92, 0.9), (14, 8, 6)), 0.8), "food.hare-meat")
    wool = icon("product.wool")
    save_icon(grade(wool, 0.0, (0.82, 0.58, 0.36), (8, 2, 0)), "product.deer-hide")
    save_icon(shrink(grade(wool, 0.0, (0.72, 0.64, 0.56), (6, 4, 2)), 0.85), "product.hare-pelt")
    # antlers: two tusks back to back, in bone and brown
    tusk = grade(icon("product.boar-tusk"), 0.6, (0.92, 0.82, 0.7))
    left = tusk.transpose(Image.FLIP_LEFT_RIGHT).rotate(-20, resample=Image.NEAREST)
    right = tusk.rotate(20, resample=Image.NEAREST)
    pair = Image.new("RGBA", (16, 16))
    pair.alpha_composite(shrink(left, 0.8), (-3, 0))
    pair.alpha_composite(shrink(right, 0.8), (3, 0))
    save_icon(pair, "product.antlers")
    save_icon(grade(icon("dish.mushroom-stew"), 1.1, (0.95, 0.72, 0.62), (4, 0, 0)), "dish.venison-stew")
    save_icon(grade(icon("dish.roast-boar"), 0.9, (1.08, 1.0, 0.9), (10, 6, 2)), "dish.roast-hare")


def deer_rows():
    sheet_json = os.path.join(WILD, "deer.json")
    meta = json.load(open(sheet_json))
    # the real rows from sheet 25 are `hit-right` / `ko-right`: never add placeholder rows next to them
    if ("hit" in meta["rows"] or "hit-right" in meta["rows"]) and not FORCE:
        return
    rows = [r for r in meta["rows"] if r not in ("hit", "ko")]
    sheet = Image.open(os.path.join(WILD, "deer.png")).convert("RGBA")
    fw, fh = meta["frame"]
    cols = sheet.width // fw
    base = sheet.crop((0, 0, sheet.width, fh * len(rows)))
    frame = lambda row, c: base.crop((c * fw, rows.index(row) * fh, (c + 1) * fw, (rows.index(row) + 1) * fh))
    hit = Image.new("RGBA", (sheet.width, fh))
    for c in range(cols):
        f = frame("walk-right", 0)
        if c % 2 == 0:
            a = arr(f)
            a[..., :3] = a[..., :3] * 0.45 + np.array([255, 90, 70]) * 0.55
            f = img(a)
        hit.alpha_composite(f, (c * fw - (1 if c % 2 == 0 else 0), 0))
    ko = Image.new("RGBA", (sheet.width, fh))
    lying = frame("eat-right", 0)
    box = lying.getbbox()
    body = lying.crop(box)
    flat = body.resize((body.width + 2, max(1, round(body.height * 0.5))), Image.NEAREST)
    flat = grade(flat, 0.85, (0.9, 0.88, 0.86))
    for c in range(cols):
        ko.alpha_composite(flat, (c * fw + (fw - flat.width) // 2, fh - flat.height - 1))
    out = Image.new("RGBA", (sheet.width, fh * (len(rows) + 2)))
    out.alpha_composite(base, (0, 0))
    out.alpha_composite(hit, (0, fh * len(rows)))
    out.alpha_composite(ko, (0, fh * (len(rows) + 1)))
    out.putpixel((0, fh * len(rows)), MARK)
    out.save(os.path.join(WILD, "deer.png"))
    meta["rows"] = rows + ["hit", "ko"]
    open(sheet_json, "w").write(json.dumps(meta) + "\n")
    print("deer.png: rows hit and ko appended (PLACEHOLDER rows, replaced by sheet 25)")


if __name__ == "__main__":
    icons()
    deer_rows()
    listing = sorted(set(LISTED) | set(made))
    open(LISTING, "w").write(json.dumps(listing, indent=2) + "\n")
    print(f"{len(made)} placeholder icons; placeholders.json lists {len(listing)}")
