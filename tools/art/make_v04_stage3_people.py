"""PLACEHOLDER art for v0.4 stage 3 (people), until Gemini sheet 25 brings the hermit (see docs/ASSETS.md).

The hermit's character sheet and portrait are the forester's, recoloured: the green hat and coat turn
into white hair and a brown sackcloth robe, the grey beard turns white. Each image carries the project's
1 px magenta marker in its top-left corner and is listed in public/assets/placeholders.json.

Usage: python3 tools/art/make_v04_stage3_people.py [--force]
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
MARK = (255, 0, 255, 255)
LISTING = os.path.join(ASSETS, "placeholders.json")
LISTED = set(json.load(open(LISTING))) if os.path.exists(LISTING) else set()
FORCE = "--force" in sys.argv
made = []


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


def hermit(src, frame_h, hair_line):
    """Green (hat, coat) -> white hair above `hair_line` in each frame, brown sackcloth below; grey -> white."""
    a = np.array(Image.open(os.path.join(ASSETS, src)).convert("RGBA")).astype(np.float32)
    r, g, b, al = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    lum = 0.3 * r + 0.59 * g + 0.11 * b
    y = np.arange(a.shape[0])[:, None] % frame_h
    y = np.broadcast_to(y, lum.shape)
    green = (g >= r) & (g > b + 4) & (al > 0)
    sat = a[..., :3].max(axis=2) - a[..., :3].min(axis=2)
    hair = green & (y < hair_line)
    robe = green & ~hair
    beard = (al > 0) & ~green & (sat < 22) & (lum > 80)
    out = a.copy()
    # white hair: bright, slightly warm, keeping the shading
    t = np.clip((lum - 40) / 110, 0, 1)
    for c, (lo, hi) in enumerate([(150, 238), (146, 234), (140, 226)]):
        out[..., c] = np.where(hair, lo + (hi - lo) * t, out[..., c])
    # sackcloth: a dull brown ramp
    for c, k in enumerate([(1.35, 18), (1.0, 8), (0.62, 2)]):
        out[..., c] = np.where(robe, lum * k[0] + k[1], out[..., c])
    # the grey beard whitens
    for c in range(3):
        out[..., c] = np.where(beard, np.minimum(240, a[..., c] * 1.35 + 40), out[..., c])
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGBA")


if __name__ == "__main__":
    if save(hermit("sprites/npc/forester.png", 32, 13), "sprites/npc/hermit.png"):
        shutil.copyfile(os.path.join(ASSETS, "sprites/npc/forester.json"), os.path.join(ASSETS, "sprites/npc/hermit.json"))
    save(hermit("ui/portraits/forester.png", 48, 19), "ui/portraits/hermit.png")
    if made:
        json.dump(sorted(LISTED | set(made)), open(LISTING, "w"), indent=2)
    print(len(made), "placeholders")
