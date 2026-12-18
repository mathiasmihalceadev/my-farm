"""Inventory icons (16x16) for every placeable decoration, drawn from its game sprite.
Reads src/content/objects.json and building.json; skips items that already have a hand-made icon
(fences, gate, chest, paths, coop, barn). Usage: python3 make_decor_icons.py"""
import json, os
import numpy as np
from PIL import Image
from common import ASSETS, fit, place, save, board

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
objects = {o["id"]: o for o in json.load(open(os.path.join(ROOT, "src/content/objects.json")))["objects"]}
placeables = json.load(open(os.path.join(ROOT, "src/content/building.json")))["placeables"]
SKIP = {"place.fence-wattle", "place.gate", "place.chest", "place.coop", "place.barn"}

def trim(a):
    ys, xs = np.nonzero(a[..., 3])
    return a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]

icons = []
for p in placeables:
    if p["item"] in SKIP:
        continue
    o = objects[p["object"]]
    img = np.asarray(Image.open(os.path.join(ASSETS, "sprites", o["sprite"] + ".png")).convert("RGBA"))
    if o.get("frames"):
        img = img[:, : o["size"][0]]
    obj = trim(img)
    icon = obj if obj.shape[0] <= 15 and obj.shape[1] <= 15 else fit(obj, 15, 15, sharpen=False, outline=False)
    out = place(icon, 16, 16, dy=-1 if icon.shape[0] < 15 else 0)
    save(out, f"items/{p['item']}.png")
    icons.append(out)
board(icons, os.path.join(os.path.dirname(__file__), "preview", "decor_icons.png"), scale=6)
print(f"wrote {len(icons)} icons")
