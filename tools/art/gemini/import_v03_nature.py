"""v0.3 nature pass: forest (codru) sprites, forage, wild bushes and their growth stages, stone wall
autotile and gate, beech furniture and the iron lantern.

Run from this folder:  python3 import_v03_nature.py
Sources: source/v03_01_nature.jpg, v03_02_forage.jpg, v03_12_extras.jpg (magenta background).
Writes:  public/assets/sprites/codru/*, sprites/decor/{lantern-iron,table-beech,chair-beech,
         bench-beech,shelf-beech}*.png, sprites/fence-stone-auto.png, sprites/gate-stone.png,
         items/<id>.png; previews in preview/v03_nature_*.png; manifest manifests/v03_nature.json.
See V03_ASSET_BRIEF.md and docs/ASSETS.md.

Scales (game px per source px), one per group of related objects:
  trees       the old beech fills 80 px wide; the other trees share it (their canvases grow to fit)
  bushes      wild hazel and bramble share one scale; forage bushes (sheet 02) share another
  small       nettle, fern, leaf pile (16 px items) share one; fern-big and leaf-pile-big another
  rocks/props each row-3 prop of sheet 01 is fitted to its own requested canvas (different kinds)
  forage      the 8 ground forage objects share one scale; the 17 icons share one (max 14 px)
  stages      the 12 growth-stage drawings of sheet 12 share one scale
  furniture   table, chair, bench, shelf share one scale; the lantern fills its 16x32 canvas
  wall        stone wall pieces at 16 px per 128 source px (one tile of wall depth)
"""
import json
import cv2
from common import *
from import_nature import key_soft, fill_holes, align, place_safe, saturate

OUT_CODRU = "sprites/codru"
PREV = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v03_nature.json")
LUMW = np.array([.3, .59, .11])
manifest = []


# ================================================================ helpers
def region(rgba, box, keep_frac=.02):
    """Object inside a hand-placed region, trimmed; small specks (< keep_frac of the largest) dropped."""
    x0, y0, x1, y1 = box
    sub = rgba[y0:y1, x0:x1].copy()
    a = sub[..., 3] > 0
    lab, n = ndimage.label(ndimage.binary_dilation(a, iterations=3))
    if n > 1:
        sizes = ndimage.sum(a, lab, range(1, n + 1))
        keep = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s >= max(30, sizes.max() * keep_frac)])
        sub[~keep] = 0
    ys, xs = np.nonzero(sub[..., 3])
    return sub[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def outline_px(rgba, strength=.6, pal=True):
    """Selective outline: bottom/right edge pixels darkened toward OUTLINE, top/left softer."""
    a = rgba[..., 3] > 0
    p = np.pad(a, 1)
    hard = a & (~p[2:, 1:-1] | ~p[1:-1, 2:])
    soft = a & (~p[:-2, 1:-1] | ~p[1:-1, :-2]) & ~hard
    out = rgba.copy()
    c = out[..., :3].astype(float)
    c[hard] = c[hard] * (1 - strength) + OUTLINE * strength
    c[soft] = c[soft] * (1 - strength * .5) + OUTLINE * strength * .5
    c = np.clip(c, 0, 255)
    out[..., :3] = snap(c) if pal else c.astype(np.uint8)
    return out


def quantize(rgb, mask, n):
    """Reduce the opaque pixels of one sprite to its own n colours (keeps whites, blues, pinks)."""
    px = rgb[mask]
    if len(px) == 0:
        return rgb
    im = Image.fromarray(px[None].astype(np.uint8)).quantize(min(n, len(px)), method=Image.MEDIANCUT,
                                                              dither=Image.NONE).convert("RGB")
    out = rgb.copy()
    out[mask] = np.asarray(im)[0]
    return out


def green(px):
    return px[:, 1] > px[:, 0] + 8


def rs(obj, nw, nh, cut=.4, drop=.3, outline=.6, pal=True, ncol=16, prefer=None, pfrac=.3):
    """Block resample to exactly nw x nh (non-uniform allowed). A target pixel is opaque when >= cut of
    its block is opaque; its colour is the mean of the brighter (1-drop) part of the block, so the
    sheet's dark lines don't swamp small details. Palette snap (pal) or per-sprite quantize, then the
    selective outline. prefer: a test on source pixels (e.g. green leaves); when at least pfrac of a
    block passes it, only those pixels give the colour (keeps a bush leafy rather than all branches)."""
    oh, ow = obj.shape[:2]
    ys = np.minimum((np.arange(oh) * nh / oh).astype(int), nh - 1)
    xs = np.minimum((np.arange(ow) * nw / ow).astype(int), nw - 1)
    a = obj[..., 3] > 0
    lum = obj[..., :3].astype(float) @ LUMW
    out = np.zeros((nh, nw, 4), np.uint8)
    col = np.zeros((nh, nw, 3))
    for ty in range(nh):
        ry = ys == ty
        for tx in range(nw):
            rx = xs == tx
            blk = a[np.ix_(ry, rx)]
            if blk.size == 0 or blk.mean() < cut:
                continue
            px = obj[np.ix_(ry, rx)][blk][:, :3].astype(float)
            l = lum[np.ix_(ry, rx)][blk]
            if prefer is not None:
                pm = prefer(px)
                if pm.mean() >= pfrac:
                    px, l = px[pm], l[pm]
            k = l >= np.quantile(l, drop)
            col[ty, tx] = px[k].mean(0); out[ty, tx, 3] = 255
    m = out[..., 3] > 0
    col = np.clip(col, 0, 255)
    out[..., :3] = (snap(col) if pal else quantize(col.astype(np.uint8), m, ncol)) * m[..., None]
    return outline_px(out, outline, pal) if outline else out


def fs(obj, s, **kw):
    oh, ow = obj.shape[:2]
    return rs(obj, max(1, round(ow * s)), max(1, round(oh * s)), **kw)


def fit_in(obj, W, H, s, **kw):
    """Group scale s, but never larger than the W x H canvas (aspect kept)."""
    oh, ow = obj.shape[:2]
    s = min(s, W / ow, H / oh)
    nw, nh = min(W, max(1, round(ow * s))), min(H, max(1, round(oh * s)))
    return rs(obj, nw, nh, **kw)


def despeckle(rgba, min_px=2):
    lab, n = ndimage.label(rgba[..., 3] > 0, structure=np.ones((3, 3)))
    if n == 0:
        return rgba
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    out = rgba.copy()
    out[np.isin(lab, 1 + np.nonzero(sizes < min_px)[0])] = 0
    return out


def tight(rgba):
    ys, xs = np.nonzero(rgba[..., 3])
    return rgba[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def centre(obj, W, H, dy=0):
    """Icon: centred on a W x H canvas."""
    out = np.zeros((H, W, 4), np.uint8)
    obj = obj[:H, :W]
    oh, ow = obj.shape[:2]
    y0, x0 = (H - oh) // 2 + dy, (W - ow) // 2
    out[y0:y0 + oh, x0:x0 + ow] = obj
    return out


def paste(dst, src, x, y):
    """Alpha-over paste with clipping."""
    H, W = dst.shape[:2]; h, w = src.shape[:2]
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    if x1 <= x0 or y1 <= y0:
        return dst
    s = src[y0 - y:y1 - y, x0 - x:x1 - x]
    m = s[..., 3] > 0
    dst[y0:y1, x0:x1][m] = s[m]
    return dst


def over(a, b):
    o = Image.fromarray(a, "RGBA"); o.alpha_composite(Image.fromarray(b, "RGBA")); return np.asarray(o).copy()


def pink_count(rgba):
    """Pinkish / purple pixels (magenta residue) on a finished sprite."""
    c = rgba[..., :3].astype(int)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    return int(((rgba[..., 3] > 0) & (R > G + 30) & (B > G + 20) & (B > .6 * R)).sum())


def fill_bg(obj):
    """RGB of transparent pixels set to the nearest opaque colour (so inpainting never pulls magenta in)."""
    a = obj[..., 3] > 0
    idx = ndimage.distance_transform_edt(~a, return_distances=False, return_indices=True)
    out = obj.copy()
    out[..., :3] = obj[idx[0], idx[1], :3]
    return out


def inpaint(obj, mask, r=6):
    """Paint the masked pixels away (fruit removed from a bush) from the surrounding leaves."""
    src = fill_bg(obj)
    m = ndimage.binary_dilation(mask, iterations=2) & (obj[..., 3] > 0)
    rgb = cv2.inpaint(np.ascontiguousarray(src[..., :3]), m.astype(np.uint8) * 255, r, cv2.INPAINT_TELEA)
    out = obj.copy(); out[..., :3] = np.where(m[..., None], rgb, obj[..., :3])
    return out


def only(full, m):
    out = np.zeros_like(full); m = m & (full[..., 3] > 0); out[m] = full[m]; return out


def nested_sets(fruit, cx, cy):
    """Fruit clusters ordered centre-first then farthest-point, split into 3 nested sets (1/3, 2/3, all)."""
    lab, n = ndimage.label(fruit[..., 3] > 0)
    cl = [(lab == i) for i in range(1, n + 1) if (lab == i).sum() >= 2]
    if not cl:
        return [fruit] * 3
    cen = [np.array(np.nonzero(m)[::-1]).mean(1) for m in cl]
    order = [int(np.argmin([np.hypot(c[0] - cx, c[1] - cy) for c in cen]))]
    while len(order) < len(cl):
        order.append(max((i for i in range(len(cl)) if i not in order),
                         key=lambda i: min(np.hypot(*(cen[i] - cen[j])) for j in order)))
    nb = len(cl); sets = []
    for cnt in (max(1, round(nb / 3)), max(min(2, nb), round(2 * nb / 3)), nb):
        m = np.zeros(fruit.shape[:2], bool)
        for i in order[:cnt]: m |= cl[i]
        sets.append(only(fruit, m))
    return sets


def save_m(rgba, rel, kind="sprite", source="", notes="", frames=None):
    save(rgba, rel)
    e = {"file": rel, "kind": kind, "size": [int(rgba.shape[1] // (frames or 1)), int(rgba.shape[0])],
         "source": source}
    if frames: e["frames"] = frames
    if notes: e["notes"] = notes
    manifest.append(e)
    pc = pink_count(rgba)
    if pc:
        print(f"  WARN {rel}: {pc} pinkish px")
    return rgba


FARMER = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "farmer.png")).convert("RGBA"))[0:32, 0:32].copy()


def board_rows(rows, path, scale=4, bg=(98, 140, 60)):
    """Preview board: several rows, each starting with the farmer frame for scale."""
    pad = 4
    rows = [[FARMER] + r for r in rows]
    W = max(sum(i.shape[1] + pad for i in r) for r in rows) + pad
    Hs = [max(i.shape[0] for i in r) + pad for r in rows]
    im = Image.new("RGBA", (W, sum(Hs) + pad), bg + (255,))
    y = pad
    for r, h in zip(rows, Hs):
        x = pad
        for i in r:
            im.alpha_composite(Image.fromarray(np.ascontiguousarray(i), "RGBA"), (x, y + h - pad - i.shape[0]))
            x += i.shape[1] + pad
        y += h
    im.resize((im.width * scale, im.height * scale), Image.NEAREST).save(path)


def existing(rel):
    return np.asarray(Image.open(os.path.join(ASSETS, rel)).convert("RGBA")).copy()


# ================================================================ sheet 01: nature
S1 = dict(
    trees=[("tree-beech-old-1", (0, 85, 583, 712), (80, 96)), ("tree-beech-old-2", (585, 30, 1122, 700), (80, 96)),
           ("tree-willow", (1125, 115, 1690, 715), (64, 80)), ("tree-hornbeam", (1700, 68, 2075, 710), (64, 80)),
           ("tree-dead", (2080, 115, 2548, 715), (64, 80))],
    bushes=[("bush-hazel", (15, 780, 318, 1085), (32, 32)), ("bramble", (325, 780, 655, 1085), (32, 32))],
    small=[("nettle", (670, 850, 960, 1085), (16, 16)), ("nettle-tall", (980, 780, 1290, 1085), (16, 24)),
           ("fern", (1300, 860, 1595, 1085), (16, 16)), ("leaf-pile", (1950, 900, 2235, 1090), (16, 16))],
    big=[("fern-big", (1600, 790, 1945, 1092), (32, 24)), ("leaf-pile-big", (2240, 860, 2576, 1090), (32, 16))],
    props=[("boulder-mossy", (20, 1140, 340, 1422), (32, 32)), ("rock-mossy", (385, 1240, 600, 1408), (16, 16)),
           ("river-stones", (675, 1245, 910, 1408), (16, 16)), ("stump-big", (945, 1130, 1305, 1418), (32, 32)),
           ("log-fallen", (1340, 1170, 1885, 1422), (64, 32)), ("clay-patch", (1915, 1228, 2272, 1422), (16, 16)),
           ("burrow", (2280, 1255, 2552, 1408), (16, 16))],
)


TREE_H = 62


def place_trunk(o, W, H):
    """Bottom-centre anchor on the trunk: the median opaque column just above the root flare goes to
    the canvas centre (the crown may lean)."""
    h = o.shape[0]
    band = o[int(h * .72):int(h * .86), :, 3] > 0
    tx = int(round(np.median(np.nonzero(band)[1]))) if band.any() else o.shape[1] // 2
    out = np.zeros((H, W, 4), np.uint8)
    paste(out, o, W // 2 - tx, H - h)
    return out


def up16(n):
    return int(np.ceil(n / 16) * 16)


def clay_patch(src):
    """Flat clay ground patch: the texture resampled to 16x16, then an irregular rounded mask
    (deterministic), outer ring a shade darker for a soft edge. No outline: it lies flat."""
    h, w = src.shape[:2]
    sq = src[:, (w - h) // 2:(w - h) // 2 + h]                       # square middle of the texture
    t = rs(sq, 16, 16, cut=.2, drop=.2, outline=0)
    rng = np.random.default_rng(7)
    ang = np.linspace(0, 2 * np.pi, 12, endpoint=False)
    rad = 7.4 + rng.uniform(-1.3, .6, 12)
    yy, xx = np.mgrid[0:16, 0:16]
    dx, dy = xx + .5 - 8, (yy + .5 - 8.3) * 1.05
    th = np.arctan2(dy, dx) % (2 * np.pi)
    r = np.interp(th, np.r_[ang, 2 * np.pi], np.r_[rad, rad[0]])
    m = np.hypot(dx, dy) <= r
    m = ndimage.binary_opening(m, iterations=1) | ndimage.binary_erosion(m, iterations=2)
    out = t.copy(); out[..., 3] = np.where(m, 255, 0)
    ring = m & ~ndimage.binary_erosion(m)
    c = out[..., :3].astype(float); c[ring] *= .86
    out[..., :3] = snap(c) * m[..., None]
    return out


def sheet01():
    rgba = key_soft(load("v03_01_nature.jpg"))
    src = "v03_01_nature.jpg"
    O = {n: region(rgba, b) for g in S1.values() for n, b, _ in g}
    out, notes = {}, {}
    num = {n: i + 1 for i, n in enumerate(n for g in S1.values() for n, _, _ in g)}

    # trees: one scale from the old beech (80x96 requested; it is wide, so its width sets the scale)
    ref = O["tree-beech-old-1"]
    s_tree = min(80 / ref.shape[1], 96 / ref.shape[0])
    T = dict(cut=.4, drop=.25)
    for n, _, (W, H) in S1["trees"]:
        kw = dict(cut=.3, drop=.15) if n == "tree-dead" else T
        if n.startswith("tree-beech-old"):
            o = despeckle(fs(O[n], s_tree, **kw), 3)
            cw, ch = max(W, up16(o.shape[1])), max(H, up16(o.shape[0]))
            out[n] = place(o, cw, ch)
            notes[n] = f"old-beech scale {s_tree:.4f}; object {o.shape[1]}x{o.shape[0]}"
        else:
            # ordinary trees: oak-sized (about 62 px tall, like tree-oak.png), each on its own canvas
            s = min(TREE_H / O[n].shape[0], (W - 2) / O[n].shape[1])
            o = despeckle(fs(O[n], s, **kw), 3)
            out[n] = place_trunk(o, W, H)
            notes[n] = f"own scale {s:.4f} (oak-sized); object {o.shape[1]}x{o.shape[0]}; trunk on the centre column"

    # wild bushes (32x32): one scale
    s_b = min(min(32 / O[n].shape[1], 32 / O[n].shape[0]) for n, _, _ in S1["bushes"])
    for n, _, (W, H) in S1["bushes"]:
        o = fs(fill_holes(saturate(O[n], 1.15, 1.0), .6, 400), s_b, cut=.35, drop=.45)
        out[n] = place(o, W, H)
        notes[n] = f"bush scale {s_b:.4f}"

    # small plants (16 px): one scale (the widest fills 16 px), never larger than the canvas
    s_s = min(min(W / O[n].shape[1], H / O[n].shape[0]) for n, _, (W, H) in S1["small"] if n != "nettle-tall")
    L = dict(cut=.35, drop=.4)
    for n, _, (W, H) in S1["small"]:
        o = despeckle(fit_in(O[n], W, H, s_s, **L))
        out[n] = place(o, W, H)
        notes[n] = f"small-plant scale {s_s:.4f}; object {o.shape[1]}x{o.shape[0]}"
    s_g = min(min(W / O[n].shape[1], H / O[n].shape[0]) for n, _, (W, H) in S1["big"])
    for n, _, (W, H) in S1["big"]:
        o = despeckle(fit_in(O[n], W, H, s_g, **L))
        out[n] = place(o, W, H)
        notes[n] = f"big-plant scale {s_g:.4f}; object {o.shape[1]}x{o.shape[0]}"

    # props: each fitted to its own canvas
    R_ = dict(cut=.45, drop=.12)
    for n, _, (W, H) in S1["props"]:
        if n == "clay-patch":
            out[n] = clay_patch(O[n]); notes[n] = "flat 16x16 ground patch, irregular rounded edge, no outline"
            continue
        if n == "burrow":
            o = fit_in(O[n], W, H, 1, cut=.4, drop=.1, outline=.35)
        else:
            o = fit_in(O[n], W, H, 1, **R_)
        out[n] = place(o, W, H)
        notes[n] = f"fitted to canvas; object {o.shape[1]}x{o.shape[0]}"

    for n, v in out.items():
        save_m(v, f"{OUT_CODRU}/{n}.png", source=f"{src} #{num[n]}", notes=notes.get(n, ""))
    old = [existing("sprites/tree-oak.png"), existing("sprites/tree-beech.png")]
    board_rows([old + [out[n] for n, _, _ in S1["trees"]],
                [existing("sprites/bush-round.png")] + [out[n] for g in ("bushes", "small", "big") for n, _, _ in S1[g]],
                [existing("sprites/rock-big.png"), existing("sprites/stump.png")] + [out[n] for n, _, _ in S1["props"]]],
               os.path.join(PREV, "v03_nature_01_nature.png"), scale=4)
    return out


# ================================================================ sheet 02: forage
S2_GROUND = [("forage-porcini", (110, 215, 330, 410)), ("forage-chanterelle", (420, 215, 640, 410)),
             ("forage-deathcap", (745, 215, 915, 412)), ("forage-acorns", (1035, 275, 1235, 405)),
             ("forage-st-johns-wort", (1330, 200, 1555, 420)), ("forage-wild-garlic", (1620, 215, 1870, 418)),
             ("forage-feather", (1965, 225, 2150, 412)), ("forage-worms", (2230, 260, 2490, 415))]
S2_BUSH = dict(bb=(80, 550, 510, 960), bbf=(575, 550, 1005, 960), rb=(1063, 550, 1515, 958),
               rbf=(1563, 550, 2015, 958), hz=(2055, 548, 2510, 965))
ICONS = ["food.porcini", "food.chanterelle", "food.deathcap", "food.blueberry", "food.raspberry", "food.hazelnut",
         "item.acorn", "item.st-johns-wort", "item.wild-garlic", "item.chamomile", "item.clay", "item.river-stone",
         "item.beech-wood", "item.bait", "sapling.blueberry", "sapling.raspberry", "sapling.hazel"]
# icons whose whites / blues / pinks the shared palette flattens: own colours
ICON_OWN = {"food.deathcap", "food.blueberry", "item.wild-garlic", "item.chamomile", "item.bait",
            "food.raspberry"}
GROUND_OWN = {"forage-deathcap", "forage-wild-garlic", "forage-worms", "forage-feather"}


def blue_mask(o):
    R, G, B = (o[..., i].astype(int) for i in range(3))
    m = (o[..., 3] > 0) & (B > R + 12) & (B > G + 8)
    m = ndimage.binary_opening(m, iterations=1)
    m = ndimage.binary_fill_holes(ndimage.binary_closing(m, iterations=2))
    return ndimage.binary_dilation(m, iterations=2) & (o[..., 3] > 0)


def red_mask(o):
    R, G, B = (o[..., i].astype(int) for i in range(3))
    m = (o[..., 3] > 0) & (R > 110) & (R > G + 55) & (R > B + 30)
    m = ndimage.binary_opening(m, iterations=1)
    m = ndimage.binary_fill_holes(ndimage.binary_closing(m, iterations=2))
    return ndimage.binary_dilation(m, iterations=2) & (o[..., 3] > 0)


def darkberry_mask(o):
    R, G, B = (o[..., i].astype(int) for i in range(3))
    lum = .3 * R + .59 * G + .11 * B
    m = (o[..., 3] > 0) & (B > G + 8) & (B + 10 >= R) & (lum < 120)
    m = ndimage.binary_opening(m, iterations=1)
    m = ndimage.binary_fill_holes(ndimage.binary_closing(m, iterations=2))
    return ndimage.binary_dilation(m, iterations=2) & (o[..., 3] > 0)


def nut_mask(o):
    """Hazelnuts: warm brown blobs in the crown (the brown stems at the base are excluded)."""
    R, G, B = (o[..., i].astype(int) for i in range(3))
    m = (o[..., 3] > 0) & (R > G + 18) & (R > B + 45) & (R > 90)
    m[int(o.shape[0] * .78):] = False
    m = ndimage.binary_opening(m, iterations=2)
    lab, n = ndimage.label(m)
    sizes = ndimage.sum(m, lab, range(1, n + 1))
    m = np.isin(lab, 1 + np.nonzero(sizes >= 120)[0])
    m = ndimage.binary_fill_holes(ndimage.binary_closing(m, iterations=3))
    return ndimage.binary_dilation(m, iterations=3) & (o[..., 3] > 0)


def fruit_overlay(src_fruited, bare_small, mask, s, LB, pal=True):
    """Fruit-only layer on a 32x32 canvas aligned to the bare sprite: the fruit pixels are cut out on
    the source (same array, so the same block grid as the whole drawing) and resampled on their own."""
    fsrc = src_fruited.copy(); fsrc[~mask] = 0
    whole = fs(src_fruited, s, **LB)
    fruit = fs(fsrc, s, cut=.3, drop=.3, outline=.45, pal=pal, ncol=6)
    c = fruit[..., :3].astype(int)                       # berry highlights: no pink
    c[..., 2] = np.minimum(c[..., 2], np.maximum(c[..., 1], c[..., 2] - np.clip(c[..., 0] - c[..., 1] - 30, 0, None)))
    fruit[..., :3] = snap(c.astype(float)) if pal else c.astype(np.uint8)
    fruit[fruit[..., 3] == 0, :3] = 0
    if pal:                                              # palette pinks -> nearest non-pink red
        import common
        full = palette()
        P = full.astype(int)
        common._PAL = full[~((P[:, 0] > P[:, 1] + 30) & (P[:, 2] > P[:, 1] + 20))]
        fruit[..., :3] = snap(fruit[..., :3].astype(float)) * (fruit[..., 3:] > 0)
        common._PAL = full
    dx, dy = align(bare_small, whole, fruit[..., 3] > 0)
    return place_safe(fruit, 32, 32, dx, dy), (dx, dy)


def sheet02():
    img = load("v03_02_forage.jpg")
    rgba = key_soft(img)
    src = "v03_02_forage.jpg"
    out, notes = {}, {}

    # ground forage (16x16): one scale, the widest object fills 15 px
    G = {n: region(rgba, b) for n, b in S2_GROUND}
    s_f = min(15 / max(o.shape[1], o.shape[0]) for o in G.values())
    for i, (n, _) in enumerate(S2_GROUND):
        o = despeckle(fit_in(G[n], 16, 16, s_f, cut=.38, drop=.3, pal=n not in GROUND_OWN, ncol=12))
        out[n] = (place(o, 16, 16), f"{src} #{i + 1}", f"forage scale {s_f:.4f}; object {o.shape[1]}x{o.shape[0]}")

    # bushes (32x32): one scale; the fruit is a separate overlay (docs/ASSETS.md "Fruit plants")
    B = {k: region(rgba, b) for k, b in S2_BUSH.items()}
    s_b = min(min(32 / o.shape[1], 32 / o.shape[0]) for o in B.values())
    LB = dict(cut=.35, drop=.45)
    bbf = fill_holes(B["bbf"], .6, 300)
    bb = fs(fill_holes(B["bb"], .6, 300), s_b, **LB)
    fruit, off = fruit_overlay(bbf, bb, blue_mask(bbf), s_b, LB, pal=False)
    out["bush-blueberry"] = (place(bb, 32, 32), f"{src} #9", f"bush scale {s_b:.4f}; bare bush")
    for k, v in enumerate(nested_sets(fruit, 16, 18)):
        out[f"bush-blueberry-fruit-{k + 1}"] = (v, f"{src} #10",
                                                f"berries only, cut from the fruited drawing, aligned on the bare bush (offset {off})")
    # raspberry: the bare drawing carries a few dark berries, painted out; red berries from the fruited one
    LR = dict(cut=.35, drop=.3, prefer=green, pfrac=.3)
    rb = saturate(fill_holes(B["rb"], .6, 300), 1.2, 1.04)
    rbf = saturate(fill_holes(B["rbf"], .6, 300), 1.2, 1.04)
    rbare = fs(inpaint(rb, darkberry_mask(rb)), s_b, **LR)
    fruit, off = fruit_overlay(rbf, rbare, red_mask(rbf), s_b, LR, pal=True)
    out["bush-raspberry"] = (place(rbare, 32, 32), f"{src} #11", f"bush scale {s_b:.4f}; its dark berries painted out")
    for k, v in enumerate(nested_sets(fruit, 16, 18)):
        out[f"bush-raspberry-fruit-{k + 1}"] = (v, f"{src} #12", f"red berries only, aligned on the bare bush (offset {off})")
    # hazel: one drawing (with nuts): nuts painted out for the bare bush, nuts alone for the overlays
    hz = fill_holes(B["hz"], .6, 300)
    nm = nut_mask(hz)
    hbare = fs(inpaint(hz, nm), s_b, **LB)
    nuts, off = fruit_overlay(hz, hbare, nm, s_b, LB, pal=True)
    out["bush-hazel-nuts"] = (place(hbare, 32, 32), f"{src} #13", f"bush scale {s_b:.4f}; nuts painted out (bare hazel planted on the farm)")
    for k, v in enumerate(nested_sets(nuts, 16, 16)):
        out[f"bush-hazel-nuts-fruit-{k + 1}"] = (v, f"{src} #13", "hazelnuts only, same drawing as the bare bush")

    # icons (16x16, centred): one scale, the largest icon is 14 px
    rows = components(rgba, min_area=150, merge=6)
    irow = [r for r in rows if len(r) == 17]
    assert irow, [len(r) for r in rows]
    I = [crop(rgba, b) for b in irow[0]]
    s_i = 14 / max(max(o.shape[:2]) for o in I)
    for i, (n, o) in enumerate(zip(ICONS, I)):
        sm = despeckle(fs(o, s_i, cut=.4, drop=.25, pal=n not in ICON_OWN, ncol=12))
        out[n] = (centre(sm, 16, 16), f"{src} #{19 + i}", f"icon scale {s_i:.4f}; {sm.shape[1]}x{sm.shape[0]}")

    for n, (v, s, nt) in out.items():
        rel = f"items/{n}.png" if n in ICONS else f"{OUT_CODRU}/{n}.png"
        kind = "icon" if n in ICONS else "sprite"
        if "-fruit-" in n: nt = "overlay: " + nt
        save_m(v, rel, kind=kind, source=s, notes=nt)
    V = {n: v for n, (v, _, _) in out.items()}
    comp = lambda b, f: over(b, f)
    board_rows([[V[n] for n, _ in S2_GROUND],
                [V["bush-blueberry"], comp(V["bush-blueberry"], V["bush-blueberry-fruit-1"]),
                 comp(V["bush-blueberry"], V["bush-blueberry-fruit-3"]), V["bush-blueberry-fruit-3"],
                 V["bush-raspberry"], comp(V["bush-raspberry"], V["bush-raspberry-fruit-1"]),
                 comp(V["bush-raspberry"], V["bush-raspberry-fruit-3"]), V["bush-raspberry-fruit-3"],
                 V["bush-hazel-nuts"], comp(V["bush-hazel-nuts"], V["bush-hazel-nuts-fruit-2"]),
                 comp(V["bush-hazel-nuts"], V["bush-hazel-nuts-fruit-3"]), V["bush-hazel-nuts-fruit-3"]],
                [existing("items/food.apple.png"), existing("items/item.wood.png")] + [V[n] for n in ICONS]],
               os.path.join(PREV, "v03_nature_02_forage.png"), scale=5)
    return V


# ================================================================ sheet 12: extras
WALL_S = 0.125          # 16 game px per 128 source px
WALL_H = 19             # front face height (cap + stones), game px
CX0, CX1 = 4, 13        # centre column of a wall tile: x 4..12 (9 px)


def wall_parts(P):
    """Game-scale pieces: horizontal face texture, caps column, narrow end face, isolated post."""
    seg, vert, post = P[1], P[2], P[0]
    sh = WALL_H / seg.shape[0]
    Hf = rs(seg, round(seg.shape[1] * sh), WALL_H, cut=.45, drop=.15, outline=.5)
    vw = CX1 - CX0
    face_src = vert[-seg.shape[0]:]
    caps_src = vert[:-seg.shape[0]]
    F = rs(face_src, vw, WALL_H, cut=.45, drop=.15, outline=.5)
    C = rs(caps_src, vw, WALL_H, cut=.45, drop=.15, outline=.5)
    Pp = fs(post, WALL_S, cut=.45, drop=.15, outline=.5)
    return Hf, C, F, Pp


def wall_frames(Hf, C, F, Pp):
    """16 frames of 16x32, index = N1 E2 S4 W8 of neighbours that are wall or gate.
    A tile draws its own wall body at the bottom (front face rows 13..31). With a south neighbour its
    centre shows the top of the wall (caps column) instead, which the south tile's face then meets;
    a lone tile is the pillar."""
    c0 = (Hf.shape[1] - 16) // 2
    mid = Hf[:, c0:c0 + 16]
    y = 32 - WALL_H
    frames = []
    for mask in range(16):
        f = np.zeros((32, 16, 4), np.uint8)
        N, E, S, W = mask & 1, mask & 2, mask & 4, mask & 8
        if mask == 0:
            paste(f, Pp, 8 - (Pp.shape[1] + 1) // 2, 32 - Pp.shape[0])
            frames.append(f); continue
        horiz = E or W
        if horiz:
            body = mid.copy()
            if not W:
                body[:, :CX0] = 0
                body[:, CX0:CX0 + 2] = Hf[:, :2]          # the segment's own left end (outline)
            if not E:
                body[:, CX1:] = 0
                body[:, CX1 - 2:CX1] = Hf[:, -2:]
            paste(f, body, 0, y)
        if S:
            paste(f, C, CX0, y)                           # wall top running south
        elif not horiz:
            paste(f, F, CX0, y)                           # south end of a north-south run
        frames.append(f)
    return np.concatenate(frames, 1)


def wood_tones(src):
    c = src[..., :3][src[..., 3] > 0].astype(float)
    lum = c @ LUMW
    q = lambda lo, hi: snap(np.median(c[(lum >= np.quantile(lum, lo)) & (lum <= np.quantile(lum, hi))], 0)[None])[0]
    return q(.03, .15), q(.35, .55), q(.65, .8), q(.88, .97)


def gate_frames(P, Hf, F):
    """4 frames 16x32: horizontal closed, horizontal open, vertical closed, vertical open.
    Horizontal: two slim stone posts at the tile edges (they also finish the wall arms next to the
    gate) with the board leaf between them. Vertical: the end face of the north wall, then the leaf
    seen edge-on (closed) or swung east and seen face-on (open)."""
    closed, open_a = P[8], P[9]
    w = closed.shape[1]
    # the closed piece is post | leaf | post (posts ~22% of its width each)
    post_l = closed[:, :int(w * .22)]
    leaf = closed[:, int(w * .22):int(w * .78)]
    post_l, leaf = tight(post_l), tight(leaf)
    ph = round(post_l.shape[0] * WALL_S)                          # gate posts stand taller than the wall
    gp = rs(post_l, 3, ph, cut=.4, drop=.15, outline=.5)
    lh = round(leaf.shape[0] * WALL_S)
    lf = rs(leaf, 10, lh, cut=.4, drop=.2, outline=.5)
    # open leaf from the "gate open" piece: the part right of its post
    ow_ = open_a.shape[1]
    oleaf = tight(open_a[:, int(ow_ * .52):])
    ol = rs(oleaf, 5, round(oleaf.shape[0] * WALL_S), cut=.4, drop=.2, outline=.5)
    frames = []
    f = np.zeros((32, 16, 4), np.uint8)
    paste(f, lf, 3, 32 - lf.shape[0] - 1)
    paste(f, gp, 0, 32 - ph); paste(f, gp, 13, 32 - ph); frames.append(f)
    f = np.zeros((32, 16, 4), np.uint8)
    paste(f, ol, 3, 32 - ol.shape[0] - 2)
    paste(f, gp, 0, 32 - ph); paste(f, gp, 13, 32 - ph); frames.append(f)
    # vertical: north end face + edge-on leaf (3 px of planks)
    dark, mid_, light, hi_ = wood_tones(leaf)
    f = np.zeros((32, 16, 4), np.uint8)
    paste(f, F, CX0, 0)
    top = 32 - lh - 1
    for yy in range(top, 31):
        for x, c in ((7, light), (8, mid_), (9, dark)):
            f[yy, x, :3] = c; f[yy, x, 3] = 255
    f[top, 7:10, :3] = (hi_, light, mid_)
    f[30, 9, :3] = OUTLINE; f[30, 7:9, :3] = (mid_, dark)
    frames.append(f)
    f = np.zeros((32, 16, 4), np.uint8)
    paste(f, F, CX0, 0)
    lf2 = rs(leaf, 7, lh, cut=.4, drop=.2, outline=.5)
    paste(f, lf2, 9, WALL_H + 3 - lf2.shape[0] + 0)
    frames.append(f)
    return np.concatenate(frames, 1)


def light_layer(day, lit):
    """Glow pixels of the lit lantern, aligned on the unlit sprite (same canvas)."""
    best = None
    A = day[..., 3] > 0
    for dy in range(-3, 4):
        for dx in range(-3, 4):
            Bm = np.roll(np.roll(lit[..., 3] > 0, dy, 0), dx, 1)
            s = (A & Bm).sum() - (A ^ Bm).sum() * .5
            if best is None or s > best[0]: best = (s, dx, dy)
    n = np.roll(np.roll(lit, best[2], 0), best[1], 1)
    c = n[..., :3].astype(float)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    lum = c @ LUMW
    glow = (n[..., 3] > 0) & (R > 150) & (G > 100) & (R - B > 50) & (lum > 120)
    glow &= A
    out = np.zeros_like(n); out[glow] = n[glow]
    return out


def sheet12():
    img = load("v03_12_extras.jpg")
    rgba = key_soft(img)
    src = "v03_12_extras.jpg"
    rows = components(rgba, min_area=150, merge=6)
    assert [len(r) for r in rows] == [11, 6, 12, 1], [len(r) for r in rows]
    P = [crop(rgba, b) for b in rows[0]]
    out = {}

    # stone wall autotile + gate; the palette's blue-greys turn mortar blue, so they are left out here
    import common
    full = palette()
    common._PAL = full[~(full[:, 2] > full[:, 0] + 12)]
    Hf, C, F, Pp = wall_parts(P)
    wall = wall_frames(Hf, C, F, Pp)
    out["sprites/fence-stone-auto"] = (wall, "sheet", 16, f"{src} #1-#8",
                                       "frame = N1 E2 S4 W8 of neighbours that are fence or gate; lone tile = pillar")
    gate = gate_frames(P, Hf, F)
    out["sprites/gate-stone"] = (gate, "sheet", 4, f"{src} #9-#10",
                                 "horizontal closed, horizontal open, vertical closed, vertical open")
    common._PAL = full

    # lantern + furniture
    D = [crop(rgba, b) for b in rows[1]]
    s_l = 30 / D[0].shape[0]
    day = place(fs(D[0], s_l, cut=.38, drop=.2, outline=.5, pal=False, ncol=14), 16, 32)
    c = day[..., :3].astype(float)
    glass = (day[..., 3] > 0) & (c[..., 2] > c[..., 1] + 12) & (c[..., 0] > c[..., 1])   # lavender glass
    g = (c @ LUMW)[..., None] * np.array([.9, .97, 1.08])
    day[glass, :3] = np.clip(g[glass], 0, 255).astype(np.uint8)
    lit_src = D[1].copy()
    c = lit_src[..., :3].astype(int)
    halo = (c[..., 0] > c[..., 1] + 25) & (c[..., 2] > c[..., 1] - 5) & (c[..., 0] > 120) & \
           ~((c[..., 0] > 200) & (c[..., 1] > 150))
    lit_src[..., 3] = np.where(halo, 0, lit_src[..., 3])
    lit = place(fs(tight(lit_src), s_l, cut=.38, drop=.2, outline=0, pal=False, ncol=14), 16, 32)
    light = light_layer(day, lit)
    out["sprites/decor/lantern-iron"] = (day, "sprite", None, f"{src} #12", f"unlit lantern, scale {s_l:.4f}")
    out["sprites/decor/lantern-iron.light"] = (light, "light", None, f"{src} #13", "glow pixels of the lit lantern only")
    furn = [("table-beech", D[2], (32, 32)), ("chair-beech", D[3], (16, 16)),
            ("bench-beech", D[4], (32, 16)), ("shelf-beech", D[5], (32, 32))]
    s_d = min(min(W / o.shape[1], H / o.shape[0]) for _, o, (W, H) in furn)
    for i, (n, o, (W, H)) in enumerate(furn):
        own = n == "shelf-beech"                                    # coloured jars
        sm = fs(o, s_d, cut=.42, drop=.15, outline=.5, pal=not own, ncol=20)
        out[f"sprites/decor/{n}"] = (place(sm, W, H), "sprite", None, f"{src} #{14 + i}",
                                     f"furniture scale {s_d:.4f}; object {sm.shape[1]}x{sm.shape[0]}")

    # growth stages: 3 plants x 4 drawings; stage 3 is the grown bush of sheet 02 (not written)
    St = [crop(rgba, b) for b in rows[2]]
    s_st = 0.105
    L = dict(cut=.35, drop=.4)
    for p, plant in enumerate(("blueberry", "raspberry", "hazel")):
        for k in range(3):
            o = St[p * 4 + k]
            W, H = (16, 32) if k < 2 else (32, 32)
            sm = despeckle(fit_in(o, W, H, s_st, **L))
            out[f"sprites/codru/bush-{plant}-stage-{k}"] = (place(sm, W, H), "sprite", None, f"{src} #{18 + p * 4 + k}",
                                                          f"stage scale {s_st:.4f}; object {sm.shape[1]}x{sm.shape[0]}")
    # storm-fallen tree
    tf = rows[3][0]
    o = crop(rgba, tf)
    sm = despeckle(fit_in(o, 64, 32, 1, cut=.38, drop=.25), 3)
    out["sprites/codru/tree-fallen"] = (place(sm, 64, 32), "sprite", None, f"{src} #30", f"fitted; object {sm.shape[1]}x{sm.shape[0]}")

    for rel, (v, kind, frames, s, nt) in out.items():
        save_m(v, rel + ".png", kind=kind, source=s, notes=nt, frames=frames)
    V = {k.split("/")[-1]: v for k, (v, *_) in out.items()}

    # pen preview: walls by neighbour mask, a gate on the bottom and right side
    def pen(Wd=6, Ht=5):
        fence = {(x, y) for x in range(Wd) for y in range(Ht) if x in (0, Wd - 1) or y in (0, Ht - 1)}
        fence |= {(2, 1), (2, 2)}                                   # an inner spur (T junction)
        gates = {(Wd // 2, Ht - 1): False, (Wd - 1, Ht // 2): True}
        im = Image.new("RGBA", (Wd * 16, Ht * 16 + 16), (0, 0, 0, 0))
        for yy in range(Ht):
            for x in range(Wd):
                if (x, yy) not in fence: continue
                m = sum(b for (dx, dy), b in (((0, -1), 1), ((1, 0), 2), ((0, 1), 4), ((-1, 0), 8)) if (x + dx, yy + dy) in fence)
                if (x, yy) in gates:
                    vert = bool(m & 5) and not (m & 10)
                    fr = (2 if vert else 0) + (1 if gates[(x, yy)] else 0)
                    t = gate[:, fr * 16:fr * 16 + 16]
                else:
                    t = wall[:, m * 16:m * 16 + 16]
                im.alpha_composite(Image.fromarray(np.ascontiguousarray(t), "RGBA"), (x * 16, yy * 16 - 16 + 16))
        return np.asarray(im).copy()
    stages = []
    for plant, grown in (("blueberry", "bush-blueberry"), ("raspberry", "bush-raspberry"), ("hazel", "bush-hazel-nuts")):
        stages += [V[f"bush-{plant}-stage-{k}"] for k in range(3)] + [existing(f"sprites/codru/{grown}.png")]
    board_rows([[V["fence-stone-auto"][:, i * 16:i * 16 + 16] for i in range(16)] + [gate],
                [pen(), existing("sprites/fence-wattle-auto.png")[:, 16 * 10:16 * 11]],
                [V["lantern-iron"], V["lantern-iron.light"], over(V["lantern-iron"], V["lantern-iron.light"]),
                 V["table-beech"], V["chair-beech"], V["bench-beech"], V["shelf-beech"], existing("sprites/decor/bench.png")],
                stages, [V["tree-fallen"]]],
               os.path.join(PREV, "v03_nature_12_extras.png"), scale=5)
    return V


if __name__ == "__main__":
    os.makedirs(PREV, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    sheet01()
    sheet02()
    sheet12()
    json.dump(manifest, open(MANIFEST, "w"), indent=1)
    print(f"wrote {len(manifest)} files")
