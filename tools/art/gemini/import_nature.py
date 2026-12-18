"""Import nature.jpg (trees, bushes, rocks, plants) and crops.jpg (crops, crop items, seeds).

Run from this folder:  python3 import_nature.py
Writes into public/assets/sprites, crops, crops5, items (see docs/ASSETS.md).

Scales: one scale per group of objects that share a canvas family (see SCALE_*). The Gemini
sheet draws small things (flowers, mushrooms) much bigger relative to trees than the game grid
allows, so a single scale for the whole nature sheet would either shrink the trees or crop the
small objects. Inside each group the scale is shared, so stages stay proportional.
"""
import sys
from common import *


# ---------------------------------------------------------------- local variants of the common helpers
def key_soft(img, fringe=55, purple=False):
    """Like common.key() but keeps thin stems and leaf edges (no opening of the foreground),
    and also removes magenta holes inside crowns. purple=True protects purple objects (eggplant):
    only bright magenta counts as background and inner holes are not cut."""
    R, G, B = img[..., 0], img[..., 1], img[..., 2]
    mag = (R + B) / 2 - G
    magenta_like = (B > .65 * R) & (B > 90)      # magenta has B close to R; reds (fruit) do not
    if purple:
        bg = ((mag > 120) & (R > 170) & (B > 170)) | (mag > 175)
        near = ndimage.binary_dilation(bg, iterations=1) & ~bg
        bg = bg | (near & (mag > 80) & magenta_like & (R > 130))
    else:
        bg = ((mag > 95) & (R > 120) & (B > 120)) | (mag > 140)
        near = ndimage.binary_dilation(bg, iterations=1) & ~bg
        bg = bg | (near & (mag > fringe) & magenta_like) | ((mag > 70) & magenta_like)
    fg = ndimage.binary_opening(~bg, iterations=1) if purple else ~bg
    col = img.copy()
    excess = np.clip((col[..., 0] + col[..., 2]) / 2 - col[..., 1] - 4, 0, None)
    edge = fg & ndimage.binary_dilation(~fg, iterations=1)
    for c in (0, 2):
        col[..., c] = np.where(edge, col[..., c] - excess, col[..., c])
    out = np.zeros(img.shape[:2] + (4,), np.uint8)
    out[..., :3] = np.clip(col, 0, 255).astype(np.uint8)
    out[..., 3] = np.where(fg, 255, 0)
    return demagenta(out, dist=1 if purple else 3)


def demagenta(rgba, k=1.0, dist=3, k_in=.0, cap=40):
    """Remove the magenta cast JPEG chroma bleeding leaves on small features (min(R-G, B-G) > 0)."""
    o = rgba.astype(float)
    d = ndimage.distance_transform_edt(rgba[..., 3] > 0)
    m = np.clip(np.minimum(o[..., 0] - o[..., 1], o[..., 2] - o[..., 1]), 0, cap)
    kk = np.where(d <= dist, k, k_in)
    o[..., 0] -= m * kk; o[..., 2] -= m * kk
    out = rgba.copy(); out[..., :3] = np.clip(o[..., :3], 0, 255).astype(np.uint8)
    return out


def fit_px(obj, scale, cut=.4, drop=.3, outline=.6):
    """Block resample: a target pixel is opaque when >= cut of its block is opaque; its colour is the
    mean of the brighter (1-drop) part of the block, so dark source outlines don't swamp small leaves.
    Then palette snap and the selective outline."""
    oh, ow = obj.shape[:2]
    nw, nh = max(1, round(ow * scale)), max(1, round(oh * scale))
    ys = np.minimum((np.arange(oh) * nh / oh).astype(int), nh - 1)
    xs = np.minimum((np.arange(ow) * nw / ow).astype(int), nw - 1)
    out = np.zeros((nh, nw, 4), np.uint8)
    a = obj[..., 3] > 0
    lum = obj[..., :3].astype(float) @ np.array([.3, .59, .11])
    col = np.zeros((nh, nw, 3))
    for ty in range(nh):
        ry = ys == ty
        for tx in range(nw):
            rx = xs == tx
            blk = a[np.ix_(ry, rx)]
            if blk.mean() < cut: continue
            px = obj[np.ix_(ry, rx)][blk][:, :3].astype(float)
            l = lum[np.ix_(ry, rx)][blk]
            k = l >= np.quantile(l, drop)
            col[ty, tx] = px[k].mean(0); out[ty, tx, 3] = 255
    out[..., :3] = snap(np.clip(col, 0, 255)) * (out[..., 3:] > 0)
    return add_outline(out, outline) if outline else out


def saturate(obj, k=1.35, bright=1.08):
    """Win back the colour JPEG chroma bleeding took from small leafy sprites."""
    o = obj.astype(float)
    g = o[..., :3].mean(-1, keepdims=True)
    boosted = np.clip((g + (o[..., :3] - g) * k) * bright, 0, 255)
    leafy = (o[..., 1] > o[..., 2]) & (o[..., 1] >= .85 * o[..., 0])   # only greens; pink canes stay muted
    o[..., :3] = np.where(leafy[..., None], boosted, o[..., :3])
    out = obj.copy(); out[..., :3] = o[..., :3].astype(np.uint8)
    return out


def fill_holes(obj, shade=.6, max_area=None):
    """Close see-through holes inside a bush/crown with the nearby colour darkened by `shade`
    (only holes up to max_area source pixels when given)."""
    a = obj[..., 3] > 0
    filled = ndimage.binary_fill_holes(a)
    holes = filled & ~a
    if max_area:
        lab, n = ndimage.label(holes)
        sizes = ndimage.sum(holes, lab, range(1, n + 1))
        holes = np.isin(lab, [i + 1 for i, sz in enumerate(sizes) if sz <= max_area])
    if not holes.any(): return obj
    out = obj.copy()
    lum = obj[..., :3].astype(float) @ np.array([.3, .59, .11])
    idx = ndimage.distance_transform_edt(~a, return_distances=False, return_indices=True)
    near = obj[idx[0], idx[1]]
    dark = (near[..., :3].astype(float) * shade).astype(np.uint8)
    out[holes, :3] = dark[holes]; out[holes, 3] = 255
    return out

PREVIEW = "/home/claude/gem_previews"
os.makedirs(PREVIEW, exist_ok=True)

# ---------------------------------------------------------------- nature.jpg
SCALE_TREE = 0.45      # grown oak 125 px -> 56 px wide
SCALE_BUSH = 0.40      # blackberry 79 px -> 32 px wide
SCALE_ROCK = 0.47
SCALE_PLANT = 0.36     # flowers, weeds, grass, mushrooms, twig (16 px wide max)

# hand-placed regions on the 1344x756 sheet (x0, y0, x1, y1); each holds exactly one object
NAT = dict(
    acorn=(420, 120, 470, 175), oak1=(500, 80, 575, 172), oak2=(598, 55, 692, 172),
    oak=(705, 28, 852, 174), stump=(866, 118, 936, 174),
    apple1=(432, 212, 500, 308), apple2=(535, 185, 637, 308), apple=(662, 172, 785, 308),
    applef=(808, 172, 932, 308),
    beech=(462, 314, 588, 468), pine=(612, 308, 716, 468), birch=(748, 314, 842, 468),
    bb0=(460, 496, 514, 546), bb=(551, 472, 649, 550), bbf=(679, 472, 778, 550),
    bround=(809, 472, 898, 551),
    rocks=(378, 594, 430, 636), rockb=(453, 568, 533, 636), twig=(553, 594, 616, 636),
    weed=(642, 572, 703, 636), grass=(733, 560, 789, 636), reeds=(820, 556, 881, 636),
    lily=(905, 582, 972, 636),
    poppy=(412, 657, 469, 724), chamomile=(496, 657, 559, 724), cornflower=(584, 657, 642, 724),
    buttercup=(674, 657, 736, 724), porcini=(766, 665, 817, 724), flyagaric=(853, 665, 906, 724),
)


def region(rgba, box):
    """Object inside a hand-placed region, trimmed to its opaque pixels; small specks dropped."""
    x0, y0, x1, y1 = box
    sub = rgba[y0:y1, x0:x1].copy()
    a = sub[..., 3] > 0
    lab, n = ndimage.label(ndimage.binary_dilation(a, iterations=2))
    if n > 1:
        sizes = ndimage.sum(a, lab, range(1, n + 1))
        keep = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s >= max(12, sizes.max() * .02)])
        sub[~keep] = 0
    ys, xs = np.nonzero(sub[..., 3])
    return sub[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def place_safe(obj, W, H, dx=0, dy=0, m=8):
    """place() that allows offsets pushing the object past the canvas edge (cropped)."""
    big = place(obj, W + 2 * m, H + 2 * m, dx, dy - m)
    return big[m:m + H, m:m + W].copy()


def fit_into(obj, W, H, scale, **kw):
    """fit_px() at the group scale, but never larger than the canvas (aspect kept)."""
    oh, ow = obj.shape[:2]
    s = min(scale, W / ow, H / oh)
    return fit_px(obj, s, **kw)


def trunk_width(obj, frac):
    """Opaque run width around the centre column at a given height fraction (from the top)."""
    y = int(obj.shape[0] * frac)
    row = obj[y, :, 3] > 0
    c = obj.shape[1] // 2
    if not row[c]:
        xs = np.nonzero(row)[0]; c = xs[np.argmin(abs(xs - c))]
    l = c
    while l > 0 and row[l - 1]: l -= 1
    r = c
    while r < len(row) - 1 and row[r + 1]: r += 1
    return r - l + 1


def red_mask(o):
    """Apples on the source: saturated reds (and their highlights), holes filled, 1 px of outline."""
    R, G, B = (o[..., i].astype(int) for i in range(3))
    m = (o[..., 3] > 0) & (R > 120) & (R > G + 55) & (R > B + 35)
    m = ndimage.binary_opening(m, iterations=1)
    m = ndimage.binary_fill_holes(ndimage.binary_closing(m, iterations=2))
    return ndimage.binary_dilation(m, iterations=2) & (o[..., 3] > 0) & ((G < R) | m)


def berry_mask(o):
    """Blackberries on the source: dark blue-purple drupes, holes filled, 1 px of outline."""
    R, G, B = (o[..., i].astype(int) for i in range(3))
    lum = .3 * R + .59 * G + .11 * B
    m = (o[..., 3] > 0) & (B > G + 6) & (B + 25 >= R) & (lum < 120)
    m = ndimage.binary_opening(m, iterations=1)
    m = ndimage.binary_fill_holes(ndimage.binary_closing(m, iterations=2))
    return ndimage.binary_dilation(m, iterations=1) & (o[..., 3] > 0)


def align(bare, fruited, mask):
    """Offset (dx, dy) of `fruited` relative to `bare` (both bottom-centred) that matches best,
    ignoring the fruit pixels."""
    H = max(bare.shape[0], fruited.shape[0]) + 12
    W = max(bare.shape[1], fruited.shape[1]) + 8
    A = place(bare, W, H, 0, -5).astype(float)
    best = None
    for dy in range(-3, 4):
        for dx in range(-3, 4):
            Bm = place(fruited, W, H, dx, dy - 5).astype(float)
            fm = place(np.dstack([mask.astype(np.uint8)] * 4) * 255, W, H, dx, dy - 5)[..., 0] > 0
            m = (A[..., 3] > 0) & (Bm[..., 3] > 0) & ~fm
            alpha_err = ((A[..., 3] > 0) != (Bm[..., 3] > 0)).sum()
            col_err = np.abs(A[m][:, :3] - Bm[m][:, :3]).sum() / max(1, m.sum())
            e = alpha_err * 4 + col_err
            if best is None or e < best[0]:
                best = (e, dx, dy)
    return best[1], best[2]


def fruit_layer(src_fruited, bare_small, mask_fn, scale, W, H, **kw):
    """Fruit-only layer on a W×H canvas aligned to the bare sprite: the fruit pixels are cut out on
    the source (same array shape, so the same block grid) and resampled on their own, which keeps
    each fruit round with its own outline."""
    m = mask_fn(src_fruited)
    fruit_src = src_fruited.copy(); fruit_src[~m] = 0
    whole = fit_px(src_fruited, scale, **kw)
    fruit = fit_px(fruit_src, scale, cut=.4, drop=.0, outline=.5)
    fruit = fruit[:whole.shape[0], :whole.shape[1]]
    dx, dy = align(bare_small, whole, fruit[..., 3] > 0)
    return place_safe(fruit, W, H, dx, dy), (dx, dy)


def only(full, m):
    out = np.zeros_like(full)
    m = m & (full[..., 3] > 0)
    out[m] = full[m]
    return out


def nature():
    rgba = key_soft(load("nature.jpg"))
    O = {k: region(rgba, b) for k, b in NAT.items()}
    for k in ("bb", "bbf", "bb0", "oak1", "apple1"):
        O[k] = saturate(O[k])
    out = {}
    T = dict(cut=.4, drop=.25)          # trees: keep most of the shading
    L = dict(cut=.35, drop=.4)          # thin leafy things: favour leaf colour over dark outlines

    # trees (one scale)
    oak = fit_px(O["oak"], SCALE_TREE, **T)
    out["tree-oak"] = place(oak, 64, 80)
    out["tree-oak-stage-0"] = place(fit_into(O["acorn"], 16, 16, SCALE_TREE, **L), 16, 16)
    # the Gemini sapling spreads its leaves wider than one tile: it is fitted to its 16 px canvas
    out["tree-oak-stage-1"] = place(fit_into(O["oak1"], 16, 32, SCALE_TREE, **L), 16, 32)
    out["tree-oak-stage-2"] = place(fit_into(O["oak2"], 32, 48, SCALE_TREE, **T), 32, 48)

    # stump: trunk as wide as the grown oak's trunk, measured on the source low on the bole
    oak_tw = trunk_width(O["oak"], .9) * SCALE_TREE
    st_scale = oak_tw / trunk_width(O["stump"], .35)
    stump = fit_px(O["stump"], st_scale, cut=.4, drop=.1)
    out["stump"] = place(stump, 32, 32)
    print(f"oak {oak.shape[1]}x{oak.shape[0]} trunk {trunk_width(oak, .9)}px; stump scale {st_scale:.3f} "
          f"-> {stump.shape[1]}x{stump.shape[0]} trunk {trunk_width(stump, .35)}px")

    apple = fit_px(O["apple"], SCALE_TREE, **T)
    applef = fit_px(O["applef"], SCALE_TREE, **T)
    out["tree-apple"] = place(apple, 64, 80)
    fruit, off = fruit_layer(fill_holes(O["applef"], 1.0, 40), apple, red_mask, SCALE_TREE, 64, 80, **T)
    lab, n = ndimage.label(fruit[..., 3] > 0)
    cl = []
    for i in range(1, n + 1):
        m = lab == i
        if m.sum() >= 6:
            px = fruit[m][:, :3].astype(int)
            red = (px[:, 0] - px[:, 1]).mean()
            ys, xs = np.nonzero(m); cl.append((m, xs.mean(), ys.mean(), red))
    # keep the four reddest apples (two on the Gemini sheet are glossy brown), then spread them
    cl = sorted(cl, key=lambda c: -c[3])[:4]
    # apples spread over the crown: start from the most central one, then farthest-point picking
    first = min(range(len(cl)), key=lambda i: abs(cl[i][1] - 32) + abs(cl[i][2] - 40) * .5)
    chosen = [first]
    while len(chosen) < min(3, len(cl)):
        chosen.append(max((i for i in range(len(cl)) if i not in chosen),
                          key=lambda i: min(np.hypot(cl[i][1] - cl[j][1], cl[i][2] - cl[j][2]) for j in chosen)))
    print(f"apples found: {len(cl)}, offset {off}")
    for k in (1, 2, 3):
        m = np.zeros(fruit.shape[:2], bool)
        for i in chosen[:k]: m |= cl[i][0]
        out[f"tree-apple-fruit-{k}"] = only(fruit, m)
    out["tree-apple-stage-0"] = out["tree-oak-stage-0"].copy()
    out["tree-apple-stage-1"] = place(fit_into(O["apple1"], 16, 32, SCALE_TREE, **L), 16, 32)
    out["tree-apple-stage-2"] = place(fit_into(O["apple2"], 32, 48, SCALE_TREE, **T), 32, 48)

    for k in ("beech", "pine", "birch"):
        out[f"tree-{k}"] = place(fit_px(O[k], SCALE_TREE, **T), 64, 80)

    # bushes (one scale); see-through holes closed so the bush reads as one mass
    LB = dict(cut=.35, drop=.55)
    bb = fit_px(fill_holes(O["bb"]), SCALE_BUSH, **LB)
    out["bush-blackberry"] = place(bb, 32, 32)
    fruit, off = fruit_layer(fill_holes(O["bbf"]), bb, berry_mask, SCALE_BUSH, 32, 32, **LB)
    lab, n = ndimage.label(fruit[..., 3] > 0)
    cl = [(lab == i) for i in range(1, n + 1) if (lab == i).sum() >= 2]
    # three nested sets of berries: ordered by farthest-point picking from the centre
    cen = [np.array(np.nonzero(m)[::-1]).mean(1) for m in cl]
    order = [int(np.argmin([np.hypot(c[0] - 16, c[1] - 20) for c in cen]))]
    while len(order) < len(cl):
        order.append(max((i for i in range(len(cl)) if i not in order),
                         key=lambda i: min(np.hypot(*(cen[i] - cen[j])) for j in order)))
    print(f"berry clusters: {len(cl)}, offset {off}")
    nb = len(cl)
    for k, cnt in ((1, max(1, round(nb / 3))), (2, max(2, round(2 * nb / 3))), (3, nb)):
        m = np.zeros(fruit.shape[:2], bool)
        for i in order[:cnt]: m |= cl[i]
        out[f"bush-blackberry-fruit-{k}"] = only(fruit, m)
    out["bush-blackberry-stage-1"] = place(fit_into(fill_holes(O["bb0"]), 16, 32, SCALE_BUSH * 1.15, **L), 16, 32)
    out["bush-blackberry-stage-0"] = place(fit_px(O["bb0"], SCALE_BUSH * .75, **L), 16, 16)
    out["bush-round"] = place(fit_px(fill_holes(O["bround"]), SCALE_BUSH, **T), 32, 32)

    # rocks
    R_ = dict(cut=.45, drop=.1)
    out["rock-small"] = place(fit_into(O["rocks"], 16, 16, SCALE_ROCK, **R_), 16, 16)
    out["rock-big"] = place(fit_into(O["rockb"], 32, 32, SCALE_ROCK, **R_), 32, 32)

    # small plants (one scale, never wider than a tile)
    P = lambda k, W, H, **kw: place(fit_into(O[k], W, H, SCALE_PLANT, **{**L, **kw}), W, H)
    out["twig"] = P("twig", 16, 16, cut=.3, drop=.2)
    out["weed"] = P("weed", 16, 16)
    out["grass-tall"] = P("grass", 16, 32)
    out["reeds"] = P("reeds", 16, 32)
    out["lily"] = P("lily", 16, 16, drop=.2)
    out["flowers/poppy"] = P("poppy", 16, 16)
    out["flowers/chamomile"] = P("chamomile", 16, 16)
    out["flowers/cornflower"] = P("cornflower", 16, 16)
    out["flowers/buttercup"] = P("buttercup", 16, 16)
    out["mushrooms/porcini"] = P("porcini", 16, 16, drop=.15)
    out["mushrooms/fly-agaric"] = P("flyagaric", 16, 16, drop=.15)

    for k, v in out.items():
        save(v, f"sprites/{k}.png")
    return out


# ---------------------------------------------------------------- crops.jpg
CROPS = ["radish", "carrot", "potato", "wheat", "tomato", "cabbage", "pumpkin", "corn", "onion",
         "garlic", "pepper", "beans", "strawberry", "eggplant", "sunflower"]
OLD4 = ["radish", "wheat", "potato", "tomato"]
SCALE_CROP = 0.30      # grown plants ~46-51 px -> 14-15 px
SCALE_ICON = 0.345     # harvested items ~46 px -> 15-16 px, seed bags -> 12x14


def crop_cells(rgba):
    """{(row, col): RGBA object}. The sheet is a 15×7 grid whose rows touch, so each row band is cut
    first (objects stand on the band's bottom), then components in it are merged per column."""
    cols = np.array([408, 487, 578, 672, 766, 858, 932])   # checked with preview_boxes()
    cells = {}
    for ri in range(15):
        y0 = 0 if ri == 0 else int(round(52 + 50.4 * (ri - 1)))
        y1 = min(rgba.shape[0], int(round(52 + 50.4 * ri)))
        band = rgba[y0:y1]
        lab, n = ndimage.label(ndimage.binary_dilation(band[..., 3] > 0, iterations=2))
        groups = {}
        for sl in ndimage.find_objects(lab):
            x0, x1 = sl[1].start, sl[1].stop
            if (band[sl][..., 3] > 0).sum() < 20: continue
            c = int(np.argmin(abs(cols - (x0 + x1) / 2)))
            g = groups.setdefault(c, [1e9, 1e9, 0, 0])
            g[:] = [min(g[0], x0), min(g[1], sl[0].start), max(g[2], x1), max(g[3], sl[0].stop)]
        assert sorted(groups) == list(range(7)), (ri, sorted(groups))
        for c, (x0, yy0, x1, yy1) in groups.items():
            cells[(ri, c)] = crop(band, (x0, yy0, x1, yy1))
    return cells


def crops():
    img = load("crops.jpg")
    cells = crop_cells(key_soft(img))
    # the eggplant's purple is too close to the magenta background for the normal keyer
    purple = crop_cells(key_soft(img, purple=True))
    for c in range(7):
        cells[(CROPS.index("eggplant"), c)] = purple[(CROPS.index("eggplant"), c)]
    out = {}
    for ri, name in enumerate(CROPS):
        stages = [fit_into(cells[(ri, c)], 16, 16, SCALE_CROP) for c in range(5)]
        out[f"crops5/{name}"] = strip([place(s, 16, 32) for s in stages], 16, 32)
        if name in OLD4:
            out[f"crops/{name}"] = strip([place(stages[i], 16, 16) for i in (0, 1, 3, 4)], 16, 16)
        out[f"items/crop.{name}"] = place(fit_into(cells[(ri, 5)], 16, 16, SCALE_ICON), 16, 16, dy=-1)
        out[f"items/seed.{name}"] = place(fit_into(cells[(ri, 6)], 16, 16, SCALE_ICON), 16, 16, dy=-1)
    for k, v in out.items():
        save(v, f"{k}.png")
    return out


def previews(N, C):
    def comp(base, *ovs):
        o = Image.fromarray(base, "RGBA")
        for v in ovs: o.alpha_composite(Image.fromarray(v, "RGBA"))
        return np.asarray(o)
    board([N["tree-oak-stage-0"], N["tree-oak-stage-1"], N["tree-oak-stage-2"], N["tree-oak"], N["stump"],
           N["tree-beech"], N["tree-pine"], N["tree-birch"]], f"{PREVIEW}/nature_trees.png")
    A = N["tree-apple"]
    board([N["tree-apple-stage-0"], N["tree-apple-stage-1"], N["tree-apple-stage-2"], A,
           comp(A, N["tree-apple-fruit-1"]), comp(A, N["tree-apple-fruit-2"]), comp(A, N["tree-apple-fruit-3"]),
           N["tree-apple-fruit-3"]], f"{PREVIEW}/nature_apple.png")
    B = N["bush-blackberry"]
    board([N["bush-blackberry-stage-0"], N["bush-blackberry-stage-1"], B, comp(B, N["bush-blackberry-fruit-1"]),
           comp(B, N["bush-blackberry-fruit-2"]), comp(B, N["bush-blackberry-fruit-3"]), N["bush-blackberry-fruit-3"],
           N["bush-round"]], f"{PREVIEW}/nature_bushes.png", scale=6)
    board([N[k] for k in ("rock-small", "rock-big", "twig", "weed", "grass-tall", "reeds", "lily", "flowers/poppy",
                          "flowers/chamomile", "flowers/cornflower", "flowers/buttercup", "mushrooms/porcini",
                          "mushrooms/fly-agaric")], f"{PREVIEW}/nature_small.png", scale=6)
    board([C[f"crops/{n}"] for n in OLD4], f"{PREVIEW}/nature_crops4.png", scale=6)
    board([C[f"crops5/{n}"] for n in CROPS[:8]], f"{PREVIEW}/nature_crops5a.png", scale=6)
    board([C[f"crops5/{n}"] for n in CROPS[8:]], f"{PREVIEW}/nature_crops5b.png", scale=6)
    for part, names in (("a", CROPS[:8]), ("b", CROPS[8:])):
        rows = []
        for n in names:
            r = np.concatenate([C[f"crops5/{n}"], np.zeros((32, 4, 4), np.uint8),
                                place(C[f"items/crop.{n}"], 16, 32), place(C[f"items/seed.{n}"], 20, 32)], 1)
            rows.append(np.concatenate([r, np.zeros((2,) + r.shape[1:], np.uint8)], 0))
        board([np.concatenate(rows, 0)], f"{PREVIEW}/nature_crops_grid_{part}.png", scale=5)
    board([C[f"items/crop.{n}"] for n in CROPS] , f"{PREVIEW}/nature_icons_crop.png", scale=6)
    board([C[f"items/seed.{n}"] for n in CROPS], f"{PREVIEW}/nature_icons_seed.png", scale=6)


if __name__ == "__main__":
    N = nature()
    C = crops()
    previews(N, C)
    print(f"wrote {len(N)} nature sprites, {len(C)} crop files")
