"""Inventory/shop icons (16x16) for animals and animal homes, drawn from their game sprites.
Animals: the first frame of the first variant, seen from the side (walk-right row) so they read at 16 px. Homes: the building sprite.
Usage: python3 make_animal_icons.py (after the importers)."""
import json, os
import numpy as np
from PIL import Image
from common import ASSETS, fit, place, save, board

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
content = json.load(open(os.path.join(ROOT, "src/content/animals.json")))

def trim(a):
    ys, xs = np.nonzero(a[..., 3])
    return a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]

def load(rel):
    return np.asarray(Image.open(os.path.join(ASSETS, "sprites", rel + ".png")).convert("RGBA"))

icons = []
for a in content["animals"]:
    sprite = a["variants"][0]["sprite"]
    meta = json.load(open(os.path.join(ASSETS, "sprites", sprite + ".json")))
    fw, fh = meta["frame"]
    row = meta["rows"].index("walk-right") if "walk-right" in meta["rows"] else 0
    frame = load(sprite)[row * fh:(row + 1) * fh, 0:fw]
    obj = trim(frame)
    # small animals are already near 16 px: keep them crisp at 1:1 when they fit
    icon = obj if obj.shape[0] <= 15 and obj.shape[1] <= 15 else fit(obj, 15, 15, sharpen=False, outline=False)
    out = place(icon, 16, 16, dy=-1)
    save(out, f"items/{a['id']}.png")
    icons.append(out)
for home, sprite in (("place.coop", "coop"), ("place.barn", "barn")):
    out = place(fit(trim(load(sprite)), 16, 15, sharpen=False, outline=False), 16, 16)
    save(out, f"items/{home}.png")
    icons.append(out)
board(icons, os.path.join(os.path.dirname(__file__), "preview", "animal_icons.png"), scale=8)
print(f"wrote {len(icons)} icons")
