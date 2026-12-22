"""v0.4 stage 6 assets: the old Codru (Gemini sheet 31 and its two fixes) and Muma Pădurii (sheet 32).

Run from this folder:  python3 import_v04_old_forest.py [trees|floor|places|ground|people|mist|sketches|muma ...]
Sources (source/): v04_31_old_forest.jpg (sheet 31), v04_31_fix_hut.jpg (the hut, front-facing),
                   v04_31_fix_stone_ring.jpg (the ring of standing stones with the altar), v04_32_muma_padurii.jpg.
Writes (public/assets/):
  sprites/oldforest/{oak-giant,beech-giant}.png (96x128), dead-giant.png (64x112)     sheet 31 row 1
  sprites/oldforest/{mossy-roots (32x16), fallen-trunk (96x32), glow-mushrooms (16x16) + .light,
                     glow-mushrooms-big (32x16) + .light, fern (16x16), idol (16x32)}  row 2
  sprites/oldforest/cauldron.png (32x32) + .light                                       row 3 (middle)
  sprites/oldforest/muma-hut.png (96x96) + .light (the green window)                    fix sheet
  sprites/oldforest/stone-ring.png (64x48)                                               fix sheet
  tilesets/ground.png tiles oldforest-moss, oldforest-moss-2, oldforest-leaves          row 4
  sprites/people/villagers-mist.png (64x32), sprites/people/grandfather.png (2 frames 32x32)   row 5
  sprites/oldforest/mist-bank.png (32x32): a soft bank of mist, drawn here (not on the sheet)
  sprites/journal/{mist,hut,people}.png: ink sketches for chapter 5's pages, from the same art
  sprites/enemy/muma-padurii.png (48x64), muma-giant.png (80x96), muma-peace.png (48x64), muma-root.png
  (16x32 x4, a root rising), muma-wisp.png (8x8 x2), each with its .json rows        sheet 32
Previews in preview/v04h_*.png; manifest manifests/v04_old_forest.json.
Scale: the three giant trees share one scale (the oak fills 96 px across), the Codru's old beeches are
80x96, the giants a head taller. Muma Pădurii stands about 45 px (the farmer 31), the forest giant about 92
(the Old Bear 40 px tall).
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

from common import ASSETS, HERE, load, crop, save
import import_v03_items as items
from import_v03_items import fit, centred, bottom, trim, prep, write
from import_characters import key2
import import_v04_combat as v4
from import_v04_story import ink, quantize, SKETCH

PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v04_old_forest.json")
SHEET = "v04_31_old_forest.jpg"
MUMA = "v04_32_muma_padurii.jpg"
OUT = "sprites/oldforest"


def unplaceholder(*rels):
    """Drop files from public/assets/placeholders.json once real art replaces them (written only if it changes)."""
    path = os.path.join(ASSETS, "placeholders.json")
    if not os.path.exists(path):
        return
    have = json.load(open(path))
    left = [p for p in have if p not in rels]
    if len(left) != len(have):
        with open(path, "w") as fh:
            json.dump(left, fh, indent=2)
            fh.write("\n")


def rows_of(name):
    rgba, rows = v4.sheet(name)
    return rgba, [sorted(r, key=lambda b: b[0]) for r in rows]


def union(*boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def obj(rgba, box, pad=4):
    return prep(crop(rgba, box, pad=pad))


def show(objs, name, scale=4):
    items.preview(objs, name, scale=scale)
    os.replace(os.path.join(PREVIEW, f"v03_items_{name}.png"), os.path.join(PREVIEW, f"v04h_{name}.png"))


def cell(f, W, H):
    """Bottom-centred in a W×H frame; wider or taller than the frame: the middle of it is kept."""
    f = trim(f)
    h, w = f.shape[:2]
    if w > W:
        x0 = (w - W) // 2
        f = trim(f[:, x0:x0 + W])
    if f.shape[0] > H:
        f = trim(f[f.shape[0] - H:])
    return bottom(f, W, H)


def piece(o, size, rel, src, note, scale=None, anchor="bottom", k=18, line=.6, colours="own"):
    s = scale or min(size[0] / o.shape[1], size[1] / o.shape[0])
    f = trim(fit(o, s, colours=colours, k=k, line=line)[0])
    img = cell(f, *size) if anchor == "bottom" else centred(f, *size)
    return write(img, rel, "sprite", f"{src} {note}", f"scale {s:.4f}")


def glow(img, test, grow=1):
    """A light layer: the pixels that shine (by `test` on their colour), a little wider, full strength."""
    c = img[..., :3].astype(int)
    m = test(c[..., 0], c[..., 1], c[..., 2]) & (img[..., 3] > 0)
    if grow:
        m = ndimage.binary_dilation(m, iterations=grow) & (img[..., 3] > 0)
    out = np.zeros_like(img)
    out[m] = img[m]
    out[m, 3] = 255
    return out


# ================================================================= sheet 31 row 1: the giant trees
def trees():
    rgba, R = rows_of(SHEET)
    oak, beech, dead = (obj(rgba, b) for b in R[0])
    s = 96 / max(oak.shape[1], beech.shape[1])           # one scale for the three: they stand together
    out = [
        piece(oak, (96, 128), f"{OUT}/oak-giant.png", SHEET, "row 1 #1", scale=s, k=22),
        piece(beech, (96, 128), f"{OUT}/beech-giant.png", SHEET, "row 1 #2", scale=s, k=22),
        piece(dead, (64, 112), f"{OUT}/dead-giant.png", SHEET, "row 1 #3", scale=min(s, 64 / dead.shape[1]), k=18),
    ]
    show([out], "trees", scale=3)


# ================================================================= row 2: the forest floor
def floor():
    rgba, R = rows_of(SHEET)
    roots, trunk, mush, cluster, fern, idol = (obj(rgba, b) for b in R[1])
    cyan = lambda r, g, b: (b > 150) & (b > r + 25) & (g > 120)
    out = [
        piece(roots, (32, 16), f"{OUT}/mossy-roots.png", SHEET, "row 2 #1", k=12),
        piece(trunk, (96, 32), f"{OUT}/fallen-trunk.png", SHEET, "row 2 #2", k=16),
        piece(mush, (16, 16), f"{OUT}/glow-mushrooms.png", SHEET, "row 2 #3", k=10, line=.4),
        piece(cluster, (32, 16), f"{OUT}/glow-mushrooms-big.png", SHEET, "row 2 #4", k=10, line=.4),
        piece(fern, (16, 16), f"{OUT}/fern.png", SHEET, "row 2 #5", k=8, line=.5),
        piece(idol, (16, 32), f"{OUT}/idol.png", SHEET, "row 2 #6", k=10),
    ]
    lights = []
    for i, name in ((2, "glow-mushrooms"), (3, "glow-mushrooms-big")):
        l = glow(out[i], cyan)
        write(l, f"{OUT}/{name}.light.png", "light", SHEET, "the caps")
        lights.append(l)
    show([out, lights], "floor", scale=5)


# ================================================================= the hut, the cauldron, the stones
def ground_row(a):
    """First row (from the bottom up) that is not mostly ground: where a drawn dirt strip ends."""
    full = a.mean(1) > .93
    y = a.shape[0] - 1
    while y > 0 and full[y]:
        y -= 1
    return y + 1


def places():
    # the hut: drawn on a strip of dirt; the strip goes, the roots that reach into it stay
    src = "v04_31_fix_hut.jpg"
    rgba = key2(load(src))
    cut = ground_row(rgba[..., 3] > 128)
    hut = prep(trim(rgba[:cut].copy()))
    s = min(96 / hut.shape[1], 96 / hut.shape[0])
    f = trim(fit(hut, s, colours="own", k=24, line=.6)[0])
    img = write(bottom(f, 96, 96), f"{OUT}/muma-hut.png", "sprite", f"{src} (strip below row {cut} cut)", f"scale {s:.4f}")
    green = lambda r, g, b: (g > 150) & (g > r + 22) & (g > b + 30)
    hl = write(glow(img, green, 0), f"{OUT}/muma-hut.light.png", "light", src, "the window")
    # the stones: one object; its grassy oval is the ground they stand on
    src2 = "v04_31_fix_stone_ring.jpg"
    rs = prep(trim(key2(load(src2))))
    s2 = min(64 / rs.shape[1], 48 / rs.shape[0])
    f2 = trim(fit(rs, s2, colours="own", k=18, line=.5)[0])
    ring = write(bottom(f2, 64, 48), f"{OUT}/stone-ring.png", "sprite", src2, f"scale {s2:.4f}")
    # the cauldron on its fire, from sheet 31 (row 3, middle)
    rgba31, R = rows_of(SHEET)
    caul = obj(rgba31, R[2][1])
    cf = piece(caul, (32, 32), f"{OUT}/cauldron.png", SHEET, "row 3 #2", k=16)
    fire = lambda r, g, b: (r > 200) & (g > 90) & (b < 120) & (r > g + 30)
    cl = write(glow(cf, fire), f"{OUT}/cauldron.light.png", "light", SHEET, "the fire")
    show([[img, hl], [ring, cf, cl]], "places", scale=3)


# ================================================================= row 4: the ground
def floor_tile(raw, box, seed, blot=1.4, specks=None):
    """A 16x16 forest-floor tile in the sheet's colours, laid out anew from periodic noise (the sheet's own
    squares repeat a visible blob on every tile): four tones in soft patches, a few specks of litter."""
    x0, y0, x1, y1 = box
    px = raw[y0 + 20:y1 - 20, x0 + 20:x1 - 20].reshape(-1, 3).astype(float)
    lum = px @ np.array([.3, .59, .11])
    tones = [px[(lum >= np.percentile(lum, a)) & (lum <= np.percentile(lum, b))].mean(0) for a, b in ((4, 20), (25, 45), (50, 70), (78, 94))]
    rng = np.random.default_rng(seed)
    n = ndimage.gaussian_filter(rng.normal(0, 1, (16, 16)), blot, mode="wrap")
    n = (n - n.mean()) / (n.std() + 1e-6)
    fine = ndimage.gaussian_filter(rng.normal(0, 1, (16, 16)), .6, mode="wrap")
    v = n * .8 + fine * .45
    q = np.digitize(v, [-.9, 0, .9])
    t = np.array(tones)[q]
    if specks is not None:
        m = rng.random((16, 16)) < .06
        t[m] = specks
    return t


def ground():
    raw = np.asarray(load(SHEET))[..., :3].copy()
    _, R = rows_of(SHEET)
    b = R[3]
    moss = floor_tile(raw, b[0], 1)
    moss2 = floor_tile(raw, b[1], 2, blot=1.1)
    lx0, ly0, lx1, ly1 = b[2]
    lp = raw[ly0 + 20:ly1 - 20, lx0 + 20:lx1 - 20].reshape(-1, 3).astype(float)
    orange = lp[(lp[:, 0] > lp[:, 1] + 30) & (lp[:, 0] > 120)]
    leaves = floor_tile(raw, b[2], 3, blot=.9, specks=orange.mean(0) if len(orange) else None)

    # a shade darker than the Codru's grass: the old forest lets little light through
    def dim(t, k=.86):
        g = t.mean(axis=2, keepdims=True)
        return np.clip((g + (t - g) * .9) * k, 0, 255)

    tiles = quantize([dim(moss), dim(moss2), dim(leaves, .9)], k=12)
    ts_png = os.path.join(ASSETS, "tilesets", "ground.png")
    ts_json = os.path.join(ASSETS, "tilesets", "ground.json")
    meta = json.load(open(ts_json))
    sheet_px = np.array(Image.open(ts_png).convert("RGBA"))
    cols = sheet_px.shape[1] // 16
    names = ["oldforest-moss", "oldforest-moss-2", "oldforest-leaves"]
    # the last free slots of the tileset (197-199), so a branch adding tiles from 193 on does not collide
    have = {t.get("type") for t in meta["tiles"]}
    for i, n in zip((197, 198, 199), names):
        if n in have:
            continue
        if any(t["id"] == i for t in meta["tiles"]):
            raise SystemExit(f"tile {i} is taken")
        meta["tiles"].append({"id": i, "type": n})
    meta["tiles"].sort(key=lambda t: t["id"])
    with open(ts_json, "w") as fh:
        json.dump(meta, fh, indent=2)
    idx = {t["type"]: t["id"] for t in meta["tiles"] if "type" in t}
    for n, t in zip(names, tiles):
        r, c = divmod(idx[n], cols)
        sheet_px[r * 16:(r + 1) * 16, c * 16:(c + 1) * 16] = np.dstack([t, np.full((16, 16), 255, np.uint8)])
    Image.fromarray(sheet_px).save(ts_png)
    items.MAN.append({"file": "tilesets/ground.png", "kind": "tiles", "source": SHEET, "notes": ", ".join(names) + " (ids 197-199)"})
    big = [np.tile(np.dstack([t, np.full((16, 16), 255, np.uint8)]), (4, 4, 1)) for t in tiles]
    show([big], "ground", scale=3)


# ================================================================= row 5: the people coming out of the mist, grandfather
def people():
    rgba, R = rows_of(SHEET)
    crowd, g1, g2 = (obj(rgba, b) for b in R[4])
    s = min(64 / crowd.shape[1], 32 / crowd.shape[0])
    f = trim(fit(crowd, s, colours="own", k=14, line=0)[0])
    vil = write(bottom(f, 64, 32), "sprites/people/villagers-mist.png", "sprite", f"{SHEET} row 5 #1", f"scale {s:.4f}")
    sg = min(32 / max(g1.shape[1], g2.shape[1]), 32 / max(g1.shape[0], g2.shape[0]))
    frames = [bottom(trim(fit(g, sg, colours="own", k=16, line=.6)[0]), 32, 32) for g in (g1, g2)]
    gp = write(np.concatenate(frames, 1), "sprites/people/grandfather.png", "sheet", f"{SHEET} row 5 #2-3", f"scale {sg:.4f}", frames=2)
    show([[vil, gp]], "people", scale=4)


# ================================================================= the mist bank (drawn here)
def mist():
    rng = np.random.default_rng(31)
    n = ndimage.gaussian_filter(rng.normal(0, 1, (32, 32)), 3.0)
    n = (n - n.min()) / (n.max() - n.min())
    yy, xx = np.mgrid[0:32, 0:32]
    # a low bank: thick at the bottom, frayed at the top, soft at the sides
    shape = np.clip(1 - ((xx - 15.5) / 17) ** 2 - ((yy - 24) / 14) ** 2, 0, 1)
    a = np.clip(shape * 1.4 * (0.55 + n * 0.6), 0, 1)
    a = np.round(a * 4) / 4 * 0.78                        # four steps of alpha, never opaque: pixel-art mist
    out = np.zeros((32, 32, 4), np.uint8)
    tone = 196 + (n * 30).astype(int)
    out[..., 0] = np.clip(tone - 6, 0, 255)
    out[..., 1] = np.clip(tone, 0, 255)
    out[..., 2] = np.clip(tone + 10, 0, 255)
    out[..., 3] = (a * 255).astype(np.uint8)
    save(out, f"{OUT}/mist-bank.png")
    items.MAN.append({"file": f"{OUT}/mist-bank.png", "kind": "sprite", "source": "drawn (noise)", "size": [32, 32]})
    show([[out]], "mist", scale=6)


# ================================================================= journal sketches for chapter 5
def sketch_of(o, name, src):
    im = Image.fromarray(o)
    s = min(SKETCH[0] / o.shape[1], SKETCH[1] / o.shape[0])
    small = np.asarray(im.resize((max(1, round(o.shape[1] * s)), max(1, round(o.shape[0] * s))), Image.LANCZOS))
    # the painted art to ink: its shading is darker than a pencil sketch's, so it is lifted first
    lifted = small.copy()
    lifted[..., :3] = np.clip(small[..., :3].astype(float) * .55 + 110, 0, 255).astype(np.uint8)
    pic = ink(lifted)
    out = np.zeros((SKETCH[1], SKETCH[0], 4), np.uint8)
    y0 = (SKETCH[1] - pic.shape[0]) // 2
    x0 = (SKETCH[0] - pic.shape[1]) // 2
    out[y0:y0 + pic.shape[0], x0:x0 + pic.shape[1]] = pic
    return write(out, f"sprites/journal/{name}.png", "sprite", src, f"ink at scale {s:.4f}")


def sketches():
    rgba, R = rows_of(SHEET)
    idol = obj(rgba, R[1][5])
    oak = obj(rgba, R[0][0])
    # the mist page: the idol before a giant tree
    h = oak.shape[0]
    big_idol = np.asarray(Image.fromarray(idol).resize((idol.shape[1] * 2, idol.shape[0] * 2), Image.LANCZOS))
    canvas = np.zeros((h, oak.shape[1] + big_idol.shape[1], 4), np.uint8)
    canvas[:, :oak.shape[1]] = oak
    canvas[h - big_idol.shape[0]:, oak.shape[1]:] = big_idol
    a = sketch_of(trim(canvas), "mist", SHEET)
    hut = key2(load("v04_31_fix_hut.jpg"))
    hut = prep(trim(hut[:ground_row(hut[..., 3] > 128)]))
    b = sketch_of(hut, "hut", "v04_31_fix_hut.jpg")
    c = sketch_of(obj(rgba, R[4][0]), "people", SHEET)
    show([[a, b, c]], "sketches", scale=4)


# ================================================================= sheet 32: Muma Pădurii
def write_sheet(rel, frame, rows_out, mirror, src, note):
    W, H = frame
    img = np.concatenate([np.concatenate([cell(f, W, H) for f in (fs * 4)[:4]], 1) for _, fs in rows_out], 0)
    write(img, f"sprites/{rel}.png", "sheet", src, note)
    with open(os.path.join(ASSETS, "sprites", f"{rel}.json"), "w") as fh:
        meta = {"frame": [W, H], "rows": [n for n, _ in rows_out]}
        if mirror:
            meta = {"frame": [W, H], "mirrorLeft": True, "rows": meta["rows"]}
        json.dump(meta, fh, indent=2)
        fh.write("\n")
    return img


def ghost(o):
    """The last frame of her walk away was drawn half see-through, so the magenta behind it tints it pink:
    the pink goes (the colour is un-mixed from the background by the soft key, then any magenta cast is
    pulled out) and she stays half see-through by her alpha."""
    out = o.copy().astype(float)
    r, g, b = out[..., 0], out[..., 1], out[..., 2]
    cast = np.clip(np.minimum(r - g, b - g), 0, None)
    out[..., 0] -= cast
    out[..., 2] -= cast
    out[..., 3] = np.where(o[..., 3] > 20, 255, 0)
    return np.clip(out, 0, 255).astype(np.uint8)


def muma():
    rgba, R = rows_of(MUMA)
    O = lambda b, pad=4: obj(rgba, b, pad)
    s = 48 / max(b[2] - b[0] for b in R[2])               # her widest pose (roots rising) fills the frame
    F = lambda o, sc=s, k=20, line=.55: trim(fit(o, sc, colours="own", k=k, line=line)[0])
    two = lambda a, b: [a, a, b, b]
    idle = [F(O(b)) for b in R[0]]
    walk = [F(O(b)) for b in R[1]]
    roots = [F(O(b)) for b in R[2]]
    r3 = R[3]
    call = [F(O(r3[0])), F(O(union(*r3[1:])))]
    tired = [F(O(b)) for b in R[4]]
    hit = [F(O(R[5][0]))]
    woman = write_sheet("enemy/muma-padurii", (48, 64), [
        ("idle-down", two(idle[0], idle[1])), ("idle-up", [idle[2]]), ("idle-right", [idle[3]]),
        ("walk-right", walk[:4]), ("walk-down", walk[4:]), ("roots", roots),
        ("call", two(*call)), ("tired", two(*tired)), ("hit", hit),
    ], True, MUMA, f"rows 1-6, scale {s:.4f}")
    # the forest giant: a bigger scale; as it shrinks back into the old woman the scale eases down to hers
    sg = 92 / max(b[3] - b[1] for b in R[6])
    g = [F(O(b), sg, 22, .6) for b in R[6]]
    r7 = R[7]
    shrink_scales = [sg, sg * .86, (sg + s) / 2 * .92, s]
    end = [F(O(b), sc, 22, .6) for b, sc in zip(r7, shrink_scales)]
    giant = write_sheet("enemy/muma-giant", (80, 96), [
        ("idle", two(g[0], g[1])), ("step", two(g[2], g[3])), ("sweep", two(g[4], g[5])), ("slam", two(g[6], g[7])),
        ("hit", [end[0]]), ("shrink", end[1:] + [end[3]]),
    ], True, MUMA, f"rows 7-8, scale {sg:.4f} (shrink {', '.join(f'{x:.3f}' for x in shrink_scales[1:])})")
    # at peace: kneeling with the green light, then walking away, the last step half see-through
    r8 = R[8]
    kneel = [F(O(b)) for b in r8[:2]]
    leave = [F(O(r8[2])), F(ghost(O(r8[3])), line=0)]
    lf = leave[1].astype(float)
    lf[..., 3] = np.where(lf[..., 3] > 0, 150, 0)          # half see-through, by its alpha
    leave[1] = lf.astype(np.uint8)
    peace = write_sheet("enemy/muma-peace", (48, 64), [("kneel", two(*kneel)), ("leave", two(*leave))], True, MUMA, f"row 9, scale {s:.4f}")
    # a root rising out of the ground (four frames: a quarter, half, three quarters, all of it), two wisps
    r9 = R[9]
    root = trim(fit(O(r9[0]), min(16 / (r9[0][2] - r9[0][0]), 32 / (r9[0][3] - r9[0][1])), colours="own", k=12, line=.6)[0])
    rise = []
    for part in (.3, .6, .85, 1):
        h = max(1, int(round(root.shape[0] * part)))
        rise.append(bottom(root[:h], 16, 32))
    write(np.concatenate(rise, 1), "sprites/enemy/muma-root.png", "sheet", MUMA, "row 10 #1, rising by rows", frames=4)
    json.dump({"frame": [16, 32], "rows": ["burst"]}, open(os.path.join(ASSETS, "sprites", "enemy", "muma-root.json"), "w"), indent=2)
    sw = min(8 / max(b[2] - b[0] for b in r9[1:]), 8 / max(b[3] - b[1] for b in r9[1:]))
    wisps = [centred(trim(fit(O(b, 2), sw, colours="own", k=6, line=0)[0]), 8, 8) for b in r9[1:]]
    write(np.concatenate(wisps, 1), "sprites/enemy/muma-wisp.png", "sheet", MUMA, "row 10 #2-3", frames=2)
    json.dump({"frame": [8, 8], "rows": ["float"]}, open(os.path.join(ASSETS, "sprites", "enemy", "muma-wisp.json"), "w"), indent=2)
    unplaceholder(*[f"sprites/enemy/{n}.png" for n in ("muma-padurii", "muma-giant", "muma-peace", "muma-root", "muma-wisp")])
    cut = lambda img, W, H, n: [img[r * H:(r + 1) * H, c * W:(c + 1) * W] for r in range(img.shape[0] // H) for c in range(n)]
    show([cut(woman, 48, 64, 4)[:12], cut(woman, 48, 64, 4)[12:], cut(giant, 80, 96, 4)[:12], cut(giant, 80, 96, 4)[12:], cut(peace, 48, 64, 4), rise + wisps], "muma", scale=3)


# ================================================================= sheet 27 (interim): the iele and their ring
MARK = (255, 0, 255, 255)


def placeholder(rgba, rel):
    """Written with the magenta marker and listed in placeholders.json: the art branch imports sheet 27 for
    good (the same names); this interim import only keeps the heart of the Codru from looking broken."""
    out = rgba.copy()
    out[0, 0] = MARK
    save(out, rel)
    path = os.path.join(ASSETS, "placeholders.json")
    have = json.load(open(path)) if os.path.exists(path) else []
    if rel.split("/", 0)[0] and rel not in have:
        with open(path, "w") as fh:
            json.dump(sorted(have + [rel]), fh, indent=2)
            fh.write("\n")


def iele():
    src = "v04_27_strigoi_pricolici_iele.jpg"
    rgba, R = rows_of(src)
    dance = [obj(rgba, b) for b in R[8]]
    beck = [obj(rgba, b) for b in R[9][:2]]
    s = 32 / max(o.shape[0] for o in dance + beck)
    F = lambda o: trim(fit(o, s, colours="own", k=12, line=.5)[0])
    d = [F(o) for o in dance]
    b = [F(o) for o in beck]

    def fade(f, a):
        out = f.copy()
        out[..., 3] = np.where(f[..., 3] > 0, int(255 * a), 0)
        # a few white sparkles where she was
        rng = np.random.default_rng(int(a * 100))
        ys, xs = np.nonzero(f[..., 3])
        for i in rng.choice(len(ys), size=min(len(ys), 6), replace=False):
            out[ys[i], xs[i]] = (255, 250, 255, 255)
        return out

    rows_out = [d, [b[0], b[0], b[1], b[1]], [fade(b[1], .7), fade(b[1], .45), fade(b[1], .22), fade(b[1], .08)]]
    img = np.concatenate([np.concatenate([cell(f, 24, 32) for f in fs], 1) for fs in rows_out], 0)
    placeholder(img, "sprites/enemy/iele.png")
    with open(os.path.join(ASSETS, "sprites", "enemy", "iele.json"), "w") as fh:
        json.dump({"frame": [24, 32], "mirrorLeft": True, "rows": ["dance", "beckon", "vanish"]}, fh, indent=2)
        fh.write("\n")
    # the rings: a patch of grass with the mushrooms; an oval of it, soft at the edge, lies flat on the moss
    rings = []
    for box, rel in zip(R[10], ("sprites/places/iele-ring.png", "sprites/places/iele-ring-glow.png")):
        o = crop(rgba, box, pad=0)
        h, w = o.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w]
        dd = ((xx - w / 2) / (w * .5)) ** 2 + ((yy - h * .52) / (h * .5)) ** 2
        o = o.copy()
        o[..., 3] = np.where(dd <= 1, o[..., 3], 0)
        f = trim(fit(o, min(48 / w, 32 / h), colours="own", k=14, line=0)[0])
        rings.append(cell(f, 48, 32))
        placeholder(rings[-1], rel)
    show([[cell(f, 24, 32) for fs in rows_out for f in fs], rings], "iele", scale=4)


STEPS = {"trees": trees, "floor": floor, "places": places, "ground": ground, "people": people, "mist": mist, "sketches": sketches, "muma": muma, "iele": iele}

if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    for step in (sys.argv[1:] or list(STEPS)):
        STEPS[step]()
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else []
    names = {m["file"] for m in items.MAN}
    json.dump([m for m in old if m["file"] not in names] + items.MAN, open(MANIFEST, "w"), indent=1)
