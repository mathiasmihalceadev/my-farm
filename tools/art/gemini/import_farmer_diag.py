"""Import farmer_diag.jpg (walking diagonally: 4 frames down-right, 4 frames up-right) into the
farmer sheet as two extra rows, `walk-downright` and `walk-upright` (left is mirrored, like the
other rows). The rows are appended after the existing ones, so earlier row indices stay; running
the script again replaces them.

Run from this folder:  python3 import_farmer_diag.py
Same pipeline as import_characters.py: soft magenta key, scale so the farmer is 31 px tall
(like the other walk rows), palette snap, frames centred on the hat so the body does not sway.
"""
import json, os
from common import *
from import_characters import FW, FH, colours, fitk, hat_x, key2, place_at, use_palette

TARGET_H = 31
ROWS = ["walk-downright", "walk-upright"]


def frames():
    rgba = key2(load("farmer_diag.jpg"))
    rows = components(rgba, min_area=400, merge=6)
    assert len(rows) == 2 and all(len(r) == 4 for r in rows), [len(r) for r in rows]
    # one scale for all eight frames: the tallest figure becomes TARGET_H px
    tallest = max(b[3] - b[1] for r in rows for b in r)
    scale = TARGET_H / tallest
    out = []
    for r in rows:
        out.append([place_at(f, FW, FH, hat_x(f)) for f in (fitk(crop(rgba, b), scale) for b in r)])
    return out


def main():
    use_palette(no_purple=True)
    new = frames()
    K = colours()
    for row in new:
        for f in row:
            # magenta fringe between the legs snaps to red: make it the outline colour (as for the other rows)
            band = f[24:]
            c = band[..., :3].astype(int)
            band[(c[..., 0] > 2 * c[..., 1]) & (c[..., 0] > 120) & (band[..., 3] > 0)] = K["out"]
    meta_path = os.path.join(ASSETS, "sprites", "farmer.json")
    meta = json.load(open(meta_path))
    sheet = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "farmer.png")).convert("RGBA")).copy()
    for name, row in zip(ROWS, new):
        strip_ = np.concatenate(row, 1)
        if name in meta["rows"]:
            i = meta["rows"].index(name)
            sheet[i * FH:(i + 1) * FH] = strip_
        else:
            meta["rows"].append(name)
            sheet = np.concatenate([sheet, strip_], 0)
    save(sheet, "sprites/farmer.png")
    with open(meta_path, "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")
    walk = [sheet[meta["rows"].index(n) * FH:(meta["rows"].index(n) + 1) * FH] for n in ("walk-down", "walk-right", "walk-up", *ROWS)]
    os.makedirs(os.path.join(HERE, "preview"), exist_ok=True)
    board(walk, os.path.join(HERE, "preview", "farmer_diag.png"), scale=5)
    print("rows:", len(meta["rows"]))


if __name__ == "__main__":
    main()
