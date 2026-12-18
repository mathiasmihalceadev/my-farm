"""Buildings and decorations from the Gemini sheets buildings.jpg and decor.jpg.

Run from this folder:  python3 import_buildings.py
Writes into public/assets/sprites (see docs/ASSETS.md); previews go to /home/claude/gem_previews.
"""
import sys
from common import *
from PIL import Image

PREV = "/home/claude/gem_previews"
os.makedirs(PREV, exist_ok=True)

# One scale per sheet. buildings.jpg: the day house (387 px wide) becomes 96 px.
S_B = 96 / 387
# decor.jpg: props at 0.23 (bench ~30 px wide). Fences and gates are rebuilt per tile:
# one tile = one tall-post spacing of the wattle panel (67 source px), i.e. 16/67 ~ 0.239,
# which also matches the buildings sheet (the fence stands ~19 px).
S_D = 0.23
S_F = 16 / 67


def obj_at(rgba, rows, *points):
    """Crop of the union of the component boxes that contain any of the given (x, y) source points."""
    sel = [b for r in rows for b in r if any(b[0] <= x < b[2] and b[1] <= y < b[3] for x, y in points)]
    if not sel:
        sys.exit(f"no object at {points}")
    box = (min(b[0] for b in sel), min(b[1] for b in sel), max(b[2] for b in sel), max(b[3] for b in sel))
    return crop(rgba, box), box


def drop_pink(rgba, thr=18):
    """Remove pixels that are still magenta-tinted (glow halos blended into the background)."""
    out = rgba.copy()
    c = out[..., :3].astype(float)
    mag = (c[..., 0] + c[..., 2]) / 2 - c[..., 1]
    pink = (mag > thr) & (c[..., 2] > c[..., 1] + 10) & (c[..., 0] > 110)
    out[..., 3] = np.where(pink, 0, out[..., 3])
    # keep only the largest connected piece (+ anything touching it)
    lab, n = ndimage.label(out[..., 3] > 0)
    if n > 1:
        sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
        keep = np.isin(lab, 1 + np.nonzero(sizes >= max(30, sizes.max() * .02))[0])
        out[..., 3] = np.where(keep, out[..., 3], 0)
    return out


def kill_purple(rgba, hmax=335, sat=.35):
    """Make magenta/purple residue transparent (dark magenta seen through slats, background shadows).
    hmax: upper hue bound in degrees (keep it below ~340 where red flowers must survive)."""
    out = rgba.copy()
    c = out[..., :3].astype(float)
    mx, mn = c.max(-1), c.min(-1)
    d = np.maximum(mx - mn, 1e-6)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    h = np.where(mx == R, ((G - B) / d) % 6, np.where(mx == G, (B - R) / d + 2, (R - G) / d + 4)) * 60
    s = d / np.maximum(mx, 1e-6)
    bad = (h >= 270) & (h <= hmax) & (s > sat) & (B > G + 15)
    out[..., 3] = np.where(bad, 0, out[..., 3])
    return out


def despeckle(rgba, min_px=3):
    """Drop tiny isolated specks left by resampling (8-connected pieces under min_px pixels)."""
    lab, n = ndimage.label(rgba[..., 3] > 0, structure=np.ones((3, 3)))
    if n == 0:
        return rgba
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    out = rgba.copy()
    out[np.isin(lab, 1 + np.nonzero(sizes < min_px)[0])] = 0
    return out


def bucket_handle(rgba):
    """The thin rope handle breaks when resampled: join the floating bar to the rim with 1 px sides."""
    lab, n = ndimage.label(rgba[..., 3] > 0, structure=np.ones((3, 3)))
    if n < 2:
        return rgba
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    body = 1 + int(np.argmax(sizes))
    out = rgba.copy()
    col = snap(np.array([[92, 70, 52]], float))[0]
    for k in range(1, n + 1):
        if k == body: continue
        ys, xs = np.nonzero(lab == k)
        for x in (xs.min() - 1, xs.max() + 1):
            y = ys.max()
            while y + 1 < out.shape[0] and lab[y + 1, x] != body:
                y += 1; out[y, x, :3] = col; out[y, x, 3] = 255
    return out


def tight(rgba):
    ys, xs = np.nonzero(rgba[..., 3])
    return rgba[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def align_offset(a, b, r=3):
    """(dx, dy) that best overlays b's alpha on a's alpha (both same canvas size)."""
    A = a[..., 3] > 0
    best = (-1, 0, 0)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            B = np.roll(np.roll(b[..., 3] > 0, dy, 0), dx, 1)
            s = (A & B).sum() - (A ^ B).sum() * .5
            if s > best[0]:
                best = (s, dx, dy)
    return best[1], best[2]


def shift(rgba, dx, dy):
    return np.roll(np.roll(rgba, dy, 0), dx, 1)


def glow_mask(rgba):
    """Warm, bright pixels (lit window glass, lantern flame)."""
    c = rgba[..., :3].astype(float)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    lum = .3 * R + .59 * G + .11 * B
    return (rgba[..., 3] > 0) & (R > 170) & (G > 120) & (R - B > 60) & (lum > 140)


def light_layer(day, night):
    """Only the glowing pixels of the night/lit variant, aligned on the day sprite."""
    dx, dy = align_offset(day, night)
    n = shift(night, dx, dy)
    m = glow_mask(n) & (day[..., 3] > 0)
    m = ndimage.binary_closing(m, iterations=1) & (day[..., 3] > 0) & (n[..., 3] > 0)
    out = np.zeros_like(n)
    out[m] = n[m]
    return out


def lantern(lit):
    """Day sprite and light layer from the lit drawing, so both line up exactly.
    (The sheet's unlit and lit lanterns are not always the same drawing.)"""
    c = lit[..., :3].astype(float)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    # salmon/pink halo pixels left from the glow blended into the magenta
    halo = (R > G + 25) & (B > G - 5) & (R > 120)
    lit = lit.copy(); lit[..., 3] = np.where(halo, 0, lit[..., 3])
    lit = drop_pink(lit)
    small = fit(lit, scale=S_D, alpha_cut=.35)
    sc = small[..., :3].astype(int)
    pinkish = (sc[..., 0] > sc[..., 1] + 40) & (sc[..., 2] > sc[..., 1] - 5)
    small[..., 3] = np.where(pinkish, 0, small[..., 3])
    sc = small[..., :3].astype(float)
    R, G, B = sc[..., 0], sc[..., 1], sc[..., 2]
    lum = .3 * R + .59 * G + .11 * B
    glow = (small[..., 3] > 0) & (R > 170) & (G > 110) & (R - B > 40) & (lum > 135)
    glow = ndimage.binary_closing(glow, iterations=1) & (small[..., 3] > 0) & (lum > 110) & (R > B)
    light = np.zeros_like(small); light[glow] = small[glow]
    day = small.copy()
    # unlit glass: cool, darker grey from the glow's own shading
    g = (lum[glow] * .55 + 30)[:, None] * np.array([.92, .97, 1.05])
    day[glow, :3] = snap(np.clip(g, 0, 255))
    return day, light


# ================================================================ buildings.jpg
def buildings():
    rgba = key(load("buildings.jpg"))
    rows = components(rgba)
    rgba = kill_purple(rgba, hmax=338)
    g = lambda *pts: fit(obj_at(rgba, rows, *pts)[0], scale=S_B)
    out = {}

    day = g((230, 200))
    night = g((670, 200))
    house = place(day, 96, 88)
    out["house"] = house
    out["house.light"] = light_layer(house, place(night, 96, 88))

    out["barn"] = place(g((1100, 200)), 96, 96)
    out["coop"] = place(g((150, 540)), 48, 64)          # 44x57 at sheet scale: taller than 48
    out["pigsty"] = place(g((380, 550)), 64, 48)        # 50x43 at sheet scale
    out["cart"] = place(g((650, 560)), 80, 64)          # 72x60 at sheet scale (long handle)
    out["well"] = place(g((970, 500), (1050, 560), (1070, 490)), 64, 64)  # pole + well + bucket: 52x49
    out["haystack"] = place(g((1220, 520)), 32, 48)

    # 1-tile props: the sheet draws them larger than a tile, so they share a smaller scale.
    S_P = 16 / 79                                       # the open chest (79 px tall) fills one tile
    chest_c = fit(obj_at(rgba, rows, (970, 690))[0], scale=S_P)
    chest_o = fit(obj_at(rgba, rows, (1060, 690))[0], scale=S_P)
    out["chest"] = strip([chest_c, chest_o], 16, 16)
    crate = obj_at(rgba, rows, (1220, 690))[0]
    out["crate"] = place(fit(crate, w=16, h=16), 16, 16)
    return out


# ================================================================ decor.jpg
def decor():
    rgba = key(load("decor.jpg"))
    rows = components(rgba)
    rgba = kill_purple(rgba)
    g = lambda *pts: fit(drop_pink(obj_at(rgba, rows, *pts)[0]), scale=S_D)
    out = {}
    for name, lit_pt, W, H in [("lantern-street", (153, 520), 16, 48),
                               ("lantern-post", (340, 520), 16, 48),
                               ("lantern-small", (510, 565), 16, 16)]:
        day, light = lantern(obj_at(rgba, rows, lit_pt)[0])
        out["decor/" + name] = place(day, W, H)
        out["decor/" + name + ".light"] = place(light, W, H)
    thin = lambda *pts: fit(drop_pink(obj_at(rgba, rows, *pts)[0]), scale=S_D, alpha_cut=.38)
    out["decor/arch-roses"] = place(thin((660, 500)), 48, 48)
    out["decor/arch-wood"] = place(thin((800, 500)), 48, 48)
    out["decor/bench"] = place(g((110, 670)), 32, 32)
    out["decor/barrel"] = place(g((240, 670)), 16, 32)
    out["decor/bucket"] = bucket_handle(place(thin((330, 690), (330, 650)), 16, 16))
    out["decor/pot-geranium"] = place(g((417, 690)), 16, 32)   # 14x18 at sheet scale
    out["decor/pot-small"] = place(g((480, 690)), 16, 16)
    out["decor/planter"] = place(g((600, 690), (575, 645)), 32, 32)  # 30x18
    out["decor/birdhouse"] = place(g((730, 660)), 16, 32)
    out["decor/scarecrow"] = place(g((826, 660)), 32, 32)      # 20x23
    out["decor/sign"] = place(g((933, 670)), 16, 32)           # 16x19
    out["decor/firewood"] = place(g((1060, 680)), 32, 32)
    out["decor/wheelbarrow"] = place(g((1060, 575)), 32, 32)
    out["decor/trough-water"] = place(g((1240, 585)), 32, 16)
    out["decor/trough-hay"] = place(g((1240, 680)), 32, 16)
    return out, rgba, rows

# ================================================================ fences and gate (decor.jpg)
def resize_src(obj, w, h):
    """Non-uniform resize of a source crop (before fit), alpha kept crisp."""
    im = Image.fromarray(obj, "RGBA").resize((w, h), Image.LANCZOS)
    a = np.asarray(im).copy(); a[..., 3] = np.where(a[..., 3] > 127, 255, 0)
    return a


def paste(dst, src, x, y):
    """Alpha-over paste with clipping (src pixels with alpha replace dst)."""
    H, W = dst.shape[:2]; h, w = src.shape[:2]
    x0, y0 = max(0, x), max(0, y); x1, y1 = min(W, x + w), min(H, y + h)
    if x1 <= x0 or y1 <= y0:
        return dst
    s = src[y0 - y:y1 - y, x0 - x:x1 - x]
    m = s[..., 3] > 0
    dst[y0:y1, x0:x1][m] = s[m]
    return dst


def defringe_wood(obj):
    """Wood never has blue above green: such pixels are magenta bleed in gaps; make them dark wood."""
    out = obj.copy()
    c = out[..., :3].astype(int)
    bad = (out[..., 3] > 0) & (c[..., 2] > c[..., 1] * .85) & (c[..., 0] > c[..., 1] + 25)
    out[bad, :3] = (58, 34, 24)
    return out


def post_cols(seg):
    """Column range [p0, p1] of the post: the run of opaque columns in the top rows nearest the centre."""
    top = seg[:3, :, 3].max(0) > 0
    runs, cur = [], []
    for x, v in enumerate(top):
        if v: cur.append(x)
        elif cur: runs.append(cur); cur = []
    if cur: runs.append(cur)
    run = min(runs, key=lambda r: abs((r[0] + r[-1]) / 2 - 7.5))
    return run[0], run[-1]


def wood_tones(src):
    """dark, mid, light, highlight wood colours (palette-snapped) from a source crop."""
    c = src[..., :3][src[..., 3] > 0].astype(float)
    lum = c @ np.array([.3, .59, .11])
    q = lambda lo, hi: snap(np.median(c[(lum >= np.quantile(lum, lo)) & (lum <= np.quantile(lum, hi))], 0)[None])[0]
    return q(.03, .15), q(.4, .6), q(.7, .85), q(.9, .98)


def wattle_frames(src):
    """Wattle autotile redrawn at 16 px with the sheet's colours.
    The sheet's weave has ~8 rods in 12 px at game scale, which resamples to noise; at 16 px a
    wattle reads as a round stake per tile and 4 rods (2 px rod + 1 px gap) that swap height at
    every stake. Returns 16 frames (16x32), index = N1 E2 S4 W8."""
    dark, mid, light, hi_ = wood_tones(src)
    out_c = OUTLINE
    base, ph, n = 31, 21, 5                 # post base row, post height, rods
    rod_top = base - 3 * n - 1              # rods: rows rod_top .. base-2
    top = base - ph + 1
    frames = []
    for mask in range(16):
        f = np.zeros((32, 16, 4), np.uint8)
        def px(x, y, c):
            if 0 <= x < 16 and 0 <= y < 32:
                f[y, x, :3] = c; f[y, x, 3] = 255
        def rod_y(k, x, sec):
            """Rods bow between stakes and swap side at every stake (over-under)."""
            d = 1 if (k + sec) % 2 else -1
            xs = (x - 0) if sec == 0 else (x - 10)
            mid = 1 <= xs <= 4 if sec == 0 else 1 <= xs <= 4
            return rod_top + 3 * k + (d if mid else 0) + 1
        if mask & 1:                        # edge-on panel up to the north neighbour (braid column)
            for y in range(base - 16 - 3 * n, base - 1):
                for i, x in enumerate((7, 8, 9)):
                    t = (y + i) % 3
                    px(x, y, (light, mid, dark)[t] if x < 9 else (mid, dark, out_c)[t])
        sides = [(8, range(0, 7), 0), (2, range(10, 16), 1)]
        for side, rng, sec in sides:        # rods behind the stake first
            if not mask & side:
                continue
            for x in rng:
                for k in range(n):
                    y = rod_y(k, x, sec)
                    px(x, y - 1, light); px(x, y, mid); px(x, y + 1, dark)
            edge = 0 if side == 8 else 15   # thin stake at the tile edge: 2 px across a joint
            for y in range(rod_top - 1, base + 1):
                px(edge, y, mid if edge == 0 else dark)
            px(edge, rod_top - 1, light)
            for k in range(n):
                if (k + sec) % 2 == 0:      # this rod passes in front of the edge stake
                    y = rod_y(k, edge, sec); px(edge, y - 1, hi_); px(edge, y, mid)
        # the round stake: lit from the top-left, cut top
        for y in range(top, base + 1):
            px(7, y, light); px(8, y, mid); px(9, y, dark)
        px(7, top, hi_); px(8, top, light); px(9, top, mid)
        px(8, top - 1, mid); px(7, base, mid); px(9, base, out_c)
        for side, xs, sec in ((8, (7, 8), 0), (2, (8, 9), 1)):   # rods wrapping in front of the stake
            if mask & side:
                for k in range(n):
                    if (k + sec) % 2 == 1:
                        y = rod_top + 3 * k + 1
                        for x in xs:
                            px(x, y - 1, hi_ if x == xs[0] else light); px(x, y, mid)
        frames.append(f)
    return np.concatenate(frames, 1), base - top + 1


def fence_sheet(rgba, seg_box, vert_box, wattle=False):
    src = defringe_wood(crop(rgba, seg_box))
    seg = fit(src, scale=S_F, alpha_cut=.45)
    if seg.shape[1] != 16:
        seg = place(seg, 16, seg.shape[0])
    p0, p1 = post_cols(seg)

    vert = fit(defringe_wood(crop(rgba, vert_box)), scale=S_F, alpha_cut=.3, outline=False)
    vert = add_outline(vert, strength=.45)
    pc = (p0 + p1 + 1) / 2
    sh = seg.shape[0]
    frames = []
    for mask in range(16):
        f = np.zeros((32, 16, 4), np.uint8)
        if mask & 1:                                    # panel up to the north neighbour's post
            v = vert[-min(32, vert.shape[0] - 0):]
            paste(f, v, round(pc - v.shape[1] / 2), 32 - v.shape[0] - 6)
        part = np.zeros_like(seg)
        part[:, p0:p1 + 1] = seg[:, p0:p1 + 1]
        if mask & 8: part[:, :p0] = seg[:, :p0]
        if mask & 2: part[:, p1 + 1:] = seg[:, p1 + 1:]
        paste(f, part, 0, 32 - sh)
        frames.append(f)
    return np.concatenate(frames, 1), seg, vert, (p0, p1)


def gate_sheet(rgba, fence_h):
    leaf = defringe_wood(crop(rgba, (818, 87, 893, 167)))   # board gate leaf, without its posts
    post = defringe_wood(crop(rgba, (947, 87, 965, 167)))   # a loose gate post
    edge = defringe_wood(crop(rgba, (249, 250, 267, 420)))  # boards seen edge-on (vertical picket piece)
    h = leaf.shape[0]
    closed = fit(resize_src(leaf, 67, round(17 / S_F)), scale=S_F)
    closed = closed[:, :16] if closed.shape[1] > 16 else closed
    open_leaf = fit(resize_src(leaf, 25, round(17 / S_F)), scale=S_F)  # swung inwards: foreshortened
    sh = 4                                               # free end rises (it swung away from us)
    ol = np.zeros((open_leaf.shape[0] + sh, open_leaf.shape[1], 4), np.uint8)
    for x in range(open_leaf.shape[1]):
        d = round(sh * x / max(1, open_leaf.shape[1] - 1))
        ol[sh - d:sh - d + open_leaf.shape[0], x] = open_leaf[:, x]
    pst = fit(post, scale=S_F)
    pst = pst[:, :3] if pst.shape[1] > 3 else pst
    edge = add_outline(fit(edge, scale=S_F, alpha_cut=.3, outline=False), strength=.45)
    frames = []
    # 0 horizontal closed
    f = np.zeros((32, 16, 4), np.uint8); paste(f, closed, 8 - closed.shape[1] // 2, 32 - closed.shape[0]); frames.append(f)
    # 1 horizontal open: hinge post on the left, leaf swung inwards
    f = np.zeros((32, 16, 4), np.uint8)
    paste(f, ol, 1, 32 - ol.shape[0] - 1)
    paste(f, pst, 0, 32 - pst.shape[0]); frames.append(f)
    # 2 vertical closed: the leaf seen edge-on, from the north post down to this tile's post
    f = np.zeros((32, 16, 4), np.uint8)
    e = edge[-(16 + fence_h):]
    paste(f, e, 8 - e.shape[1] // 2, 32 - e.shape[0])
    paste(f, pst, 8 - pst.shape[1] // 2, 32 - pst.shape[0]); frames.append(f)
    # 3 vertical open: leaf swung east along the south edge, seen face-on but foreshortened
    f = np.zeros((32, 16, 4), np.uint8)
    paste(f, open_leaf, 9, 32 - open_leaf.shape[0])
    paste(f, pst, 8 - pst.shape[1] // 2, 32 - pst.shape[0]); frames.append(f)
    return np.concatenate(frames, 1)


def fences():
    rgba = key(load("decor.jpg"))
    rgba = kill_purple(rgba, hmax=348)
    wattle, fence_h = wattle_frames(defringe_wood(crop(rgba, (86, 88, 153, 168))))
    picket, pseg, pvert, pp = fence_sheet(rgba, (63, 296, 130, 377), (247, 248, 269, 422))
    gate = gate_sheet(rgba, fence_h)
    return {"fence-wattle-auto": wattle, "fence-picket-auto": picket, "gate": gate}


def pen(sheet, gate, W=6, H=5):
    """Preview: a W×H pen with a gate in the bottom and right sides, frames chosen by neighbour mask."""
    fence = {(x, y) for x in range(W) for y in range(H) if x in (0, W - 1) or y in (0, H - 1)}
    gates = {(W // 2, H - 1): False, (W - 1, H // 2): True}
    img = np.zeros((H * 16 + 16, W * 16 + 32, 4), np.uint8)
    for y in range(H):
        for x in range(W):
            if (x, y) not in fence: continue
            m = sum(b for (dx, dy), b in (((0, -1), 1), ((1, 0), 2), ((0, 1), 4), ((-1, 0), 8)) if (x + dx, y + dy) in fence)
            if (x, y) in gates:
                vert = bool(m & 5) and not (m & 10)
                fr = (2 if vert else 0) + (1 if gates[(x, y)] else 0)
                f = gate[:, fr * 16:fr * 16 + 16]
            else:
                f = sheet[:, m * 16:m * 16 + 16]
            paste(img, f, x * 16 + 8, y * 16)
    return img



if __name__ == "__main__":
    b = buildings()
    d, drgba, drows = decor()
    fz = fences()
    allout = {**b, **d, **fz}
    for k, v in allout.items():
        allout[k] = v = despeckle(v, 2 if k.endswith(".light") else 3)
        save(v, f"sprites/{k}.png")
        print(f"{k}: {v.shape[1]}x{v.shape[0]}")
    farmer = np.zeros((32, 16, 4), np.uint8); farmer[..., :3] = (200, 60, 60); farmer[..., 3] = 160
    lit_house = allout["house"].copy(); m = allout["house.light"][..., 3] > 0; lit_house[m] = allout["house.light"][m]
    b = {k: allout[k] for k in b}; d = {k: allout[k] for k in d}; fz = {k: allout[k] for k in fz}
    g = fz["gate"]
    board([pen(fz["fence-wattle-auto"], g), pen(fz["fence-picket-auto"], g), farmer], f"{PREV}/buildings_pen.png", scale=5)
    board([fz["fence-wattle-auto"]], f"{PREV}/buildings_fence_w.png", scale=5)
    board([fz["fence-picket-auto"], g], f"{PREV}/buildings_fence_p.png", scale=5)
    board([farmer, b["house"], lit_house, b["barn"], b["coop"], b["pigsty"], b["cart"], b["well"], b["haystack"], b["chest"], b["crate"], farmer],
          f"{PREV}/buildings_b.png", scale=3)
    items = [v for k, v in d.items() if not k.endswith(".light")]
    board([farmer] + items, f"{PREV}/buildings_decor.png", scale=4)
    lights = []
    for k in d:
        if k.endswith(".light"):
            base = d[k[:-6]].copy(); m = d[k][..., 3] > 0; base[m] = d[k][m]
            lights += [d[k[:-6]], base, d[k]]
    board(lights, f"{PREV}/buildings_lights.png", scale=6, bg=(30, 30, 50))
