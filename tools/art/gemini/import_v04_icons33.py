"""Gemini sheet 33: the seven village letters and nine loose item icons that were still PLACEHOLDERS,
plus the three village journal pages (copies of the torn page, like every other page.*).

Run from this folder:  python3 import_v04_icons33.py
Source (source/): v04_33_icons.jpg (2304x1728 JPEG on magenta), two rows, left to right:
  row 1  letter.teacher, letter.smith, letter.widow, letter.child, letter.miller, letter.shepherd, letter.bride
  row 2  item.moonstone, item.candle-blessed, dish.roast-hare (drawn as a roast bird; kept), product.bone-dust,
         product.black-pelt, item.rag-doll, item.towel-embroidered, item.flute, item.rope
Writes public/assets/items/<id>.png (16x16), page.swamp-key / page.village-night / page.mayor (= page.leaving);
preview in preview/v04_33_icons.png (the new icons beside existing neighbours), manifest
manifests/v04_icons33.json; drops the ids from public/assets/placeholders.json.

Same pipeline as import_v03_items.icon_set: soft magenta key (key2), demagenta, one scale per row, block
"mode" resample, hybrid palette, selective dark outline, pink edge pixels to the outline.
letter.child: its binding holes came out magenta; they are filled with a dark paper-shadow brown first.
"""
import json, os, shutil
import numpy as np
from PIL import Image
from scipy import ndimage

from common import ASSETS, HERE, OUTLINE, board, crop
import import_v03_items as items
import import_v04_combat as v4
from import_v04_story import unplaceholder

SRC = "v04_33_icons.jpg"
PREVIEW = os.path.join(HERE, "preview", "v04_33_icons.png")
MANIFEST = os.path.join(HERE, "manifests", "v04_icons33.json")
LETTERS = ["letter.teacher", "letter.smith", "letter.widow", "letter.child", "letter.miller", "letter.shepherd",
           "letter.bride"]
ITEMS = ["item.moonstone", "item.candle-blessed", "dish.roast-hare", "product.bone-dust", "product.black-pelt",
         "item.rag-doll", "item.towel-embroidered", "item.flute", "item.rope"]
PAGES = ["page.swamp-key", "page.village-night", "page.mayor"]
HOLE = (96, 66, 46)                 # binding holes of the child's notebook page: paper shadow, not magenta


def fill_holes(rgba, box, close=9, colour=HOLE):
    """Transparent pockets inside an object's outline (closed mask) become opaque `colour`."""
    x0, y0, x1, y1 = box
    sub = rgba[y0:y1, x0:x1]
    a = sub[..., 3] > 127
    inside = ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(a, close), iterations=close))[close:-close, close:-close]
    pocket = inside & ~a
    sub[pocket, :3] = colour
    sub[pocket, 3] = 255
    return int(pocket.sum())


def stamp(f, src, mask, colour, thr=.1):
    """Tiny accents the resample loses (the child's sun, the candle flame, the moonstone's crescent):
    where enough of a game pixel's source block holds them, the pixel takes the accent colour."""
    m = Image.fromarray(mask.astype(np.uint8) * 255)
    small = np.asarray(m.resize(f.shape[1::-1], Image.BOX)) / 255 > thr
    small &= f[..., 3] > 0
    out = f.copy()
    out[small, :3] = colour
    return out


def lum(o):
    return o[..., :3].astype(float) @ [.3, .59, .11]


def tuned(o, name, s):
    """Per-icon fit where the row's defaults lose the object. Returns the fitted object and a note."""
    R, G, B = (o[..., i].astype(float) for i in range(3))
    a = o[..., 3] > 127
    if name == "letter.child":
        f, _ = items.fit(o, s)
        f = stamp(f, o, a & (R > 200) & (G > 110) & (G < 200) & (B < 120) & (R - B > 110), (226, 140, 44), .08)
        hole = a & (np.abs(R - HOLE[0]) < 6) & (np.abs(G - HOLE[1]) < 6) & (np.abs(B - HOLE[2]) < 6)
        line = a & (lum(o) < 185) & (lum(o) > 110) & (np.abs(R - B) < 70) & ndimage.binary_erosion(a, iterations=12)
        f = stamp(f, o, line, (176, 156, 134), .22)
        return stamp(f, o, hole, HOLE, .05), "the writing, the crayon sun and the binding holes stamped back"
    if name == "item.candle-blessed":
        f, _ = items.fit(o, s * 1.05, sx=s * 1.6, line=0, colours="own", k=10)
        f = items.outline(f, .7)
        top = np.arange(o.shape[0])[:, None] < .2 * o.shape[0]
        f = stamp(f, o, a & top & (R > 230) & (G > 150) & (B < 140), (250, 206, 84), .15)
        return f, "widened 1.5x (at the row's scale it was 4 px wide); flame stamped yellow"
    if name == "item.moonstone":
        s2 = s * 1.14
        f, _ = items.fit(o, s2)
        h, w = o.shape[:2]
        yy, xx = np.mgrid[:h, :w]
        box = (xx > .25 * w) & (xx < .72 * w) & (yy > .18 * h) & (yy < .66 * h)
        inner = ndimage.binary_erosion(a, iterations=10)
        f = stamp(f, o, inner & box & (lum(o) < 178), (112, 124, 158), .14)
        return f, f"scale {s2:.4f}; the crescent stamped back"
    if name == "item.rope":
        o = o.copy()
        h, w = o.shape[:2]
        fill_holes(o, (0, 0, w, h), close=16, colour=(84, 66, 46))
        f, _ = items.fit(o, s * 1.1)
        return f, f"scale {s * 1.1:.4f}; gaps between the strands filled with rope shadow (else the coil reads as a bone)"
    f, _ = items.fit(o, s)
    return f, ""


def row(rgba, boxes, names, notes=None):
    objs = [items.prep(crop(rgba, b, pad=4), n) for b, n in zip(boxes, names)]
    s = items.row_scale(objs, 14, 14)
    out = []
    for o, n, b in zip(objs, names, boxes):
        f, nt = tuned(o, n, s)
        nt = "; ".join(x for x in (f"row scale {s:.4f}", nt, (notes or {}).get(n, "")) if x)
        out.append(items.write(items.centred(f, 16, 16), f"items/{n}.png", "icon", f"{SRC} ({b[0]},{b[1]})", nt))
    return out, s


def main():
    rgba, rows = v4.sheet(SRC)
    assert [len(r) for r in rows] == [7, 9], [len(r) for r in rows]
    n = fill_holes(rgba, rows[0][3])
    print(f"  letter.child: {n} hole px filled")
    letters, s1 = row(rgba, rows[0], LETTERS)
    things, s2 = row(rgba, rows[1], ITEMS, notes={"dish.roast-hare": "drawn as a roast bird on a plate; kept"})
    print(f"  scales: letters {s1:.4f}, items {s2:.4f}")
    page = os.path.join(ASSETS, "items", "page.leaving.png")
    for p in PAGES:
        shutil.copyfile(page, os.path.join(ASSETS, "items", f"{p}.png"))
        items.MAN.append({"file": f"items/{p}.png", "kind": "icon", "size": [16, 16], "source": "items/page.leaving.png",
                          "notes": "the same torn page as page.leaving (sheet 23)"})
    unplaceholder(*[f"items/{n}.png" for n in LETTERS + ITEMS + PAGES])
    ref = [items.read_icon(n) for n in ("page.leaving", "item.candle", "product.wolf-pelt", "product.hare-pelt",
                                         "dish.roast-chicken", "item.flour", "item.journal", "item.ore-iron")]
    lines = [letters + [items.read_icon("page.mayor")], things, ref]
    pad, sc = 4, 6
    W = max(len(r) for r in lines) * (16 + pad) + pad
    canvas = np.zeros((len(lines) * (16 + pad), W, 4), np.uint8)
    for j, r in enumerate(lines):
        for i, ic in enumerate(r):
            canvas[j * (16 + pad):j * (16 + pad) + 16, pad + i * (16 + pad):pad + i * (16 + pad) + 16] = ic
    board([canvas], PREVIEW, scale=sc)
    with open(MANIFEST, "w") as fh:
        json.dump(items.MAN, fh, indent=1); fh.write("\n")


if __name__ == "__main__":
    main()
