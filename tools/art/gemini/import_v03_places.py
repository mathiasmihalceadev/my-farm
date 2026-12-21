"""v0.3 places and cave objects from the Gemini sheets v03_03_places.jpg and v03_05_cave.jpg.

Run from this folder:  python3 import_v03_places.py
Writes into public/assets/sprites/places/ and public/assets/sprites/cave/ (see docs/ASSETS.md),
previews to preview/v03_places_<sheet>.png and the manifest manifests/v03_places.json.

Pipeline (see V03_ASSET_BRIEF.md): soft magenta key (background un-mixed, pink fringe and glow
halos removed) -> block resample at a shared scale per group -> palette snap (or a per-sprite
colour reduction for glowing / bluish things the palette lacks) -> selective outline -> canvas,
bottom-centre anchored. Night glows get a <name>.light.png of the same size.

Scales:
  places buildings  S_BLD = 96 / 436: the repaired watermill (436 source px wide) is 96 px wide;
                    stana, mill-ruin, mill, watchtower, camp and cave-entrance share it.
  troita            its own scale so it stands 48 px tall (at S_BLD it would be 68 px).
  oak-ancient       its own scale, fitted into 96x112 (it is a tree, not a building).
  bridges           one transform for both, fitted exactly onto the 48x64 grid footprint.
  row-4 props       S_PROP: the open chest (143 px tall) fills one tile; signpost and trail
                    marker share it. dig-spot (a flat ground mark) is fitted into 16x16.
  mill              the three drawings have the same wheel (only water drops differ), so the
                    3 frames turn the spokes of drawing 1 by 0/15/30 deg (8 spokes: seamless loop).
  cave ores         S_ORE: an ore rock (206 px wide) is 16 px wide; crystals share it.
"""
import json
from common import *
import common

HERE_P = os.path.join(HERE, "preview")
MANI = os.path.join(HERE, "manifests", "v03_places.json")
MAGENTA = np.array([252, 4, 251.])
PLACES = "sprites/places"
CAVE = "sprites/cave"

# ---------------------------------------------------------------- palette (no magenta-purples)
_FULL = palette().copy()
_BAD = {"#721f56", "#ab467c"}
common._PAL = _FULL[[i for i, c in enumerate(_FULL)
                     if "#%02x%02x%02x" % tuple(int(v) for v in c) not in _BAD]]


# ---------------------------------------------------------------- keying
def key_soft(img, lo=40, hi=185):
    """Magenta -> soft alpha by un-mixing the background colour (min(R,B)-G measures magenta
    without touching reds, oranges and pinks). Returns RGBA uint8 with the un-mixed colour."""
    R, G, B = img[..., 0], img[..., 1], img[..., 2]
    m = np.minimum(R, B) - G
    a = np.clip(1 - (m - lo) / (hi - lo), 0, 1)
    a[a < .1] = 0
    F = np.clip((img - (1 - a[..., None]) * MAGENTA) / np.maximum(a[..., None], 1e-3), 0, 255)
    out = np.zeros(img.shape[:2] + (4,), np.uint8)
    out[..., :3] = F.astype(np.uint8)
    out[..., 3] = (a * 255).astype(np.uint8)
    return out


def hue_sat(c):
    c = c.astype(float)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    mx, mn = c.max(-1), c.min(-1)
    d = np.maximum(mx - mn, 1e-6)
    h = np.where(mx == R, ((G - B) / d) % 6, np.where(mx == G, (B - R) / d + 2, (R - G) / d + 4)) * 60
    return h, d / np.maximum(mx, 1e-6), mx


def kill_purple(rgba, hmax=335, sat=.3):
    """Magenta/purple residue (fringe, glow halos blended into the background) -> transparent."""
    h, s, _ = hue_sat(rgba[..., :3])
    c = rgba[..., :3].astype(int)
    bad = (h >= 268) & (h <= hmax) & (s > sat) & (c[..., 2] > c[..., 1] + 12)
    out = rgba.copy()
    out[..., 3] = np.where(bad, 0, out[..., 3])
    return out


def demagenta(rgba, dist=3, cap=40):
    """Remove the magenta cast JPEG chroma bleeding leaves near edges (min(R-G, B-G) > 0)."""
    o = rgba.astype(float)
    d = ndimage.distance_transform_edt(rgba[..., 3] > 0)
    m = np.clip(np.minimum(o[..., 0] - o[..., 1], o[..., 2] - o[..., 1]), 0, cap)
    m = np.where(d <= dist, m, 0)
    o[..., 0] -= m; o[..., 2] -= m
    out = rgba.copy(); out[..., :3] = np.clip(o[..., :3], 0, 255).astype(np.uint8)
    return out


def sheet(name):
    """Keyed sheet + its object boxes (rows of (x0, y0, x1, y1))."""
    img = load(name)
    rgba = key_soft(img)
    hard = rgba.copy(); hard[..., 3] = np.where(rgba[..., 3] > 127, 255, 0)
    rows = components(hard, min_area=200, merge=6)
    return img, rgba, rows


def obj_box(rows, *points):
    sel = [b for r in rows for b in r if any(b[0] <= x < b[2] and b[1] <= y < b[3] for x, y in points)]
    if not sel:
        raise SystemExit(f"no object at {points}")
    return (min(b[0] for b in sel), min(b[1] for b in sel), max(b[2] for b in sel), max(b[3] for b in sel))


def cut(rgba, box, pad=4, keep_min=0.0):
    """Crop a box (with a little padding), drop pieces of other objects / tiny specks, trim."""
    x0, y0, x1, y1 = box
    sub = rgba[max(0, y0 - pad):y1 + pad, max(0, x0 - pad):x1 + pad].copy()
    a = sub[..., 3] > 127
    lab, n = ndimage.label(ndimage.binary_dilation(a, iterations=3))
    if n > 1:
        sizes = ndimage.sum(a, lab, range(1, n + 1))
        thr = max(30, sizes.max() * keep_min)
        keep = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s >= thr])
        sub[~keep] = 0
    return trim(sub)


def trim(o):
    ys, xs = np.nonzero(o[..., 3])
    return o[ys.min():ys.max() + 1, xs.min():xs.max() + 1] if len(ys) else o


def clean(obj, hmax=335):
    """Source-level clean up: purple residue out, magenta cast off the edges."""
    return trim(demagenta(kill_purple(obj, hmax=hmax)))


# ---------------------------------------------------------------- resampling
def resample(obj, sx, sy=None, cut_=.45, drop=.25, size=None):
    """Block resample. A game pixel is opaque when the mean source alpha of its block >= cut_;
    its colour is the mean of the brighter (1-drop) part of the block's solid pixels, so the
    sheet's dark line work does not swamp small features. Returns RGBA float colours + alpha."""
    sy = sy or sx
    oh, ow = obj.shape[:2]
    nw, nh = size if size else (max(1, round(ow * sx)), max(1, round(oh * sy)))
    ys = np.minimum((np.arange(oh) * nh / oh).astype(int), nh - 1)
    xs = np.minimum((np.arange(ow) * nw / ow).astype(int), nw - 1)
    a = obj[..., 3].astype(float) / 255
    solid = a > .5
    lum = obj[..., :3].astype(float) @ np.array([.3, .59, .11])
    out = np.zeros((nh, nw, 4), np.uint8)
    col = np.zeros((nh, nw, 3))
    for ty in range(nh):
        ry = ys == ty
        for tx in range(nw):
            rx = xs == tx
            if a[np.ix_(ry, rx)].mean() < cut_:
                continue
            blk = solid[np.ix_(ry, rx)]
            if not blk.any():
                continue
            px = obj[np.ix_(ry, rx)][blk][:, :3].astype(float)
            l = lum[np.ix_(ry, rx)][blk]
            k = l >= np.quantile(l, drop)
            col[ty, tx] = px[k].mean(0); out[ty, tx, 3] = 255
    out[..., :3] = np.clip(col, 0, 255).astype(np.uint8)
    return out


def colours(o, mode="pal", n=16):
    """pal: snap to the shared palette. quant: reduce to the sprite's own n colours (keeps blues,
    glows and whites the palette lacks)."""
    out = o.copy()
    m = o[..., 3] > 0
    if not m.any():
        return out
    if mode == "pal":
        out[..., :3] = snap(o[..., :3].astype(float)) * m[..., None]
    else:
        px = o[..., :3][m]
        im = Image.fromarray(px[None].astype(np.uint8))
        q = np.asarray(im.quantize(min(n, len(px)), method=Image.MEDIANCUT, dither=Image.NONE).convert("RGB"))[0]
        out[..., :3][m] = q
    return out


def outline(o, strength=.6, mode="pal"):
    """Selective outline: outermost pixels darkened towards #26180f, stronger bottom/right."""
    a = o[..., 3] > 0
    p = np.pad(a, 1)
    hard = a & (~p[2:, 1:-1] | ~p[1:-1, 2:])
    soft = a & (~p[:-2, 1:-1] | ~p[1:-1, :-2]) & ~hard
    c = o[..., :3].astype(float)
    c[hard] = c[hard] * (1 - strength) + OUTLINE * strength
    c[soft] = c[soft] * (1 - strength * .5) + OUTLINE * strength * .5
    out = o.copy()
    out[..., :3] = np.clip(c, 0, 255).astype(np.uint8)
    if mode == "pal":
        out[..., :3] = snap(out[..., :3].astype(float)) * a[..., None]
    return out


def despeckle(o, min_px=3):
    lab, n = ndimage.label(o[..., 3] > 0, structure=np.ones((3, 3)))
    if n == 0:
        return o
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    out = o.copy()
    out[np.isin(lab, 1 + np.nonzero(sizes < min_px)[0])] = 0
    return out


def make(obj, sx, sy=None, mode="pal", n=16, cut_=.45, drop=.25, line=.6, size=None, speck=3):
    small = resample(obj, sx, sy, cut_=cut_, drop=drop, size=size)
    small = colours(small, mode, n)
    if line:
        small = outline(small, line, mode)
    return despeckle(small, speck)


def place_c(obj, W, H, dx=0, dy=0):
    """Bottom-centre on W×H; parts outside the canvas are cut (and reported by the caller)."""
    out = np.zeros((H, W, 4), np.uint8)
    oh, ow = obj.shape[:2]
    x0 = (W - ow) // 2 + dx; y0 = H - oh + dy
    for y in range(oh):
        Y = y0 + y
        if not 0 <= Y < H:
            continue
        xa, xb = max(0, x0), min(W, x0 + ow)
        row = obj[y, xa - x0:xb - x0]
        m = row[..., 3] > 0
        out[Y, xa:xb][m] = row[m]
    return out


def layer(sprite, mask):
    out = np.zeros_like(sprite)
    out[mask] = sprite[mask]
    return out


def lum_of(o):
    return o[..., :3].astype(float) @ np.array([.3, .59, .11])


# ---------------------------------------------------------------- output bookkeeping
OUT = {}        # rel path -> array
MANIFEST = []


def emit(rel, arr, kind, source, notes="", frames=None):
    OUT[rel] = arr
    e = {"file": rel + ".png", "kind": kind, "size": [int(arr.shape[1] // (frames or 1)), int(arr.shape[0])],
         "source": source}
    if frames:
        e["frames"] = frames
    if notes:
        e["notes"] = notes
    MANIFEST.append(e)


def farmer_frame():
    f = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "farmer.png")).convert("RGBA"))
    return f[:32, :32].copy()


def lit(sprite, light):
    out = sprite.copy(); m = light[..., 3] > 0; out[m] = light[m]
    return out


# ================================================================ v03_03_places.jpg
S_BLD = 96 / 436
S_PROP = 16 / 143


def places():
    src = "v03_03_places.jpg"
    img, rgba, rows = sheet(src)
    b = lambda *p: obj_box(rows, *p)

    # --- troita (own scale: 48 px tall) and its light layer from the blessed drawing
    t_day = clean(cut(rgba, b((275, 250))))
    t_bl = clean(cut(rgba, b((765, 250))), hmax=345)
    s_t = 48 / t_day.shape[0]
    troita = place_c(make(t_day, s_t, mode="quant", n=18), 32, 48)
    troita_light = troita_light_layer(troita, t_bl, s_t)
    emit(f"{PLACES}/troita", troita, "sprite", f"{src} #0", f"own scale {s_t:.4f} (48 px tall)")
    emit(f"{PLACES}/troita.light", troita_light, "light", f"{src} #1",
         "carved cross face of the blessed drawing; drawn over troita.png at night / when blessed")

    # --- stana: log hut + broken wattle pen
    stana_src = clean(cut(rgba, (1085, 70, 1780, 412), keep_min=.0))
    stana = make(stana_src, S_BLD, speck=4)
    W = 160 if stana.shape[1] > 128 else (128 if stana.shape[1] > 96 else 96)
    stana = place_c(stana, W, 80)
    emit(f"{PLACES}/stana", stana, "sprite", f"{src} #2",
         f"log hut + broken pen at the building scale: {W}x80 (pen makes it wider than 128)")

    # --- mill-ruin
    ruin = make(clean(cut(rgba, b((2280, 250)), keep_min=.0)), S_BLD, speck=4)
    ruin_w = ruin.shape[1]
    emit(f"{PLACES}/mill-ruin", place_c(ruin, 96, 96), "sprite", f"{src} #3",
         f"building scale; drawn {ruin.shape[1]}x{ruin.shape[0]}")

    # --- mill: 3 frames, building from the first drawing, wheel area from each drawing
    mill = mill_frames(rgba, rows)
    emit(f"{PLACES}/mill", np.concatenate(mill, 1), "sheet", f"{src} #4-#6",
         "3 frames 96x96: spokes turned 0/15/30 deg (loops), building and wheel from drawing 1", frames=3)

    # --- bridges: one transform for both, exactly 48x64
    for name, pt, i in (("bridge-broken", (1835, 640), 7), ("bridge", (2290, 640), 8)):
        o = clean(cut(rgba, b(pt)))
        br = make(o, 0, size=(48, 64), cut_=.5)
        emit(f"{PLACES}/{name}", br, "sprite", f"{src} #{i}",
             "seen from above, spans bottom to top; fitted onto exactly 48x64 (x 0.196, y 0.189)")

    # --- oak-ancient: own scale into 96x112
    oak_src = clean(cut(rgba, b((270, 1150))))
    s_oak = min(96 / oak_src.shape[1], 112 / oak_src.shape[0])
    oak = place_c(make(oak_src, s_oak, speck=4), 96, 112)
    emit(f"{PLACES}/oak-ancient", oak, "sprite", f"{src} #9", f"own scale {s_oak:.4f}")

    # --- fairy ring (day) + light layer of the night drawing's mushrooms
    fr_day = clean(cut(rgba, b((770, 1000))))
    fr_night = clean(cut(rgba, b((1290, 1000))), hmax=345)
    s_fr = 48 / fr_day.shape[1]
    ring = make(fr_day, s_fr, mode="quant", n=20)
    FH = 32
    ring_c = place_c(ring, 48, FH)
    ring_light = fairy_light(ring_c, fr_night, s_fr, FH)
    emit(f"{PLACES}/fairy-ring", ring_c, "sprite", f"{src} #10",
         f"flat ground ring {ring.shape[1]}x{ring.shape[0]} on a 48x{FH} canvas")
    emit(f"{PLACES}/fairy-ring.light", ring_light, "light", f"{src} #11",
         "mushroom pixels of the day ring, coloured from the night drawing (exact fit on fairy-ring.png)")

    # --- watchtower
    wt = make(clean(cut(rgba, b((1860, 1000)))), S_BLD, speck=4)
    WH = 80 if wt.shape[0] <= 80 else 96
    emit(f"{PLACES}/watchtower", place_c(wt, 48, WH), "sprite", f"{src} #12",
         f"building scale; drawn {wt.shape[1]}x{wt.shape[0]} -> 48x{WH}")

    # --- camp, cave entrance (building scale)
    camp = make(clean(cut(rgba, b((760, 1300)))), S_BLD, speck=4)
    CW, CH = -(-camp.shape[1] // 16) * 16, -(-camp.shape[0] // 16) * 16
    emit(f"{PLACES}/camp", place_c(camp, CW, CH), "sprite", f"{src} #13",
         f"building scale; drawn {camp.shape[1]}x{camp.shape[0]}")
    cave = make(clean(cut(rgba, b((1230, 1300)))), S_BLD, speck=4)
    VW, VH = -(-cave.shape[1] // 16) * 16, -(-cave.shape[0] // 16) * 16
    emit(f"{PLACES}/cave-entrance", place_c(cave, VW, VH), "sprite", f"{src} #14",
         f"building scale; drawn {cave.shape[1]}x{cave.shape[0]}")

    # --- row 4 props (own scale S_PROP)
    ch_c = make(clean(cut(rgba, b((1550, 1360)))), S_PROP, mode="quant", n=14)
    ch_o = make(clean(cut(rgba, b((1715, 1350)))), S_PROP, mode="quant", n=14)
    emit(f"{PLACES}/chest-old", np.concatenate([place_c(ch_c, 16, 16), place_c(ch_o, 16, 16)], 1),
         "sheet", f"{src} #15-#16", "closed, open with gold", frames=2)
    dig_src = clean(cut(rgba, b((1960, 1370))))
    dig = make(dig_src, 16 / dig_src.shape[1], line=.35)
    emit(f"{PLACES}/dig-spot", place_c(dig, 16, 16), "sprite", f"{src} #17",
         f"flat mark, own scale (fills 16 px wide: {dig.shape[1]}x{dig.shape[0]})")
    sign = make(clean(cut(rgba, b((2215, 1320)))), S_PROP)
    emit(f"{PLACES}/signpost", place_c(sign, 16, 32), "sprite", f"{src} #18", "prop scale")
    mark = make(clean(cut(rgba, b((2440, 1350)))), S_PROP)
    emit(f"{PLACES}/trail-marker", place_c(mark, 16, 16), "sprite", f"{src} #19", "prop scale")

    lights = {"troita": troita_light, "fairy-ring": ring_light}
    return lights


def troita_light_layer(troita, blessed_src, s):
    """The carved cross face of the blessed drawing, aligned on the day troita (roof, stone
    base and flowers stay dark)."""
    bl = place_c(make(blessed_src, s, mode="quant", n=16), 32, 48)
    dx, dy = align_offset(troita, bl)
    bl = np.roll(np.roll(bl, dy, 0), dx, 1)
    mask = cross_mask(troita) & (bl[..., 3] > 0)
    out = np.zeros_like(troita)
    out[mask] = bl[mask]
    return out


def span(row):
    xs = np.nonzero(row)[0]
    return (xs[0], xs[-1]) if len(xs) else None


def cross_mask(troita):
    """Cross face, found from the silhouette: the roof is a solid inverted V whose two slopes
    leave see-through gaps beside the cross's top arm; below them the horizontal arm (the widest
    rows between the eaves and the bar), then the vertical bar down to the stone base."""
    a = troita[..., 3] > 0
    H, W = a.shape
    rows = [span(a[y]) for y in range(H)]
    gaps = [y for y in range(H) if rows[y] and (~a[y, rows[y][0]:rows[y][1] + 1]).any() and y < H // 2]
    g0 = g1 = gaps[0]                                 # first run of gap rows: top arm between the slopes
    while g1 in gaps:
        g1 += 1
    yb = int(H * .58)                                 # a row in the middle of the bar
    b0, b1 = rows[yb]
    arm = [y for y in range(g1, yb) if rows[y] and rows[y][1] - rows[y][0] > (b1 - b0) + 6]
    a_last = arm[-1]
    a0, a1 = rows[a_last]                             # arm extent below the eaves
    base = next(y for y in range(yb, H) if a[y, b0 - 1] or a[y, b1 + 1])   # stone base reached
    m = np.zeros_like(a)
    m[g0:base, b0:b1 + 1] = True                      # vertical bar incl. the top arm
    m[g1:a_last + 1, a0:a1 + 1] = True                # horizontal arm
    return m & a


def align_offset(a, b, r=3):
    A = a[..., 3] > 0
    best = (-1e9, 0, 0)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            B = np.roll(np.roll(b[..., 3] > 0, dy, 0), dx, 1)
            s = (A & B).sum() - (A ^ B).sum() * .5
            if s > best[0]:
                best = (s, dx, dy)
    return best[1], best[2]


def shroom_mask(o):
    c = o[..., :3].astype(int)
    h, sat, v = hue_sat(o[..., :3])
    inner = ndimage.binary_erosion(o[..., 3] > 0, iterations=1)
    red = (c[..., 0] > c[..., 1] + 50) & (c[..., 0] > 120)
    white = (c[..., 0] >= c[..., 1]) & (lum_of(o) > 120) & (c[..., 2] > 75)
    return inner & (red | white)


def fairy_light(ring, night_src, s, FH):
    """Mushroom pixels of the day ring (so the light sits exactly on them), coloured from the
    night drawing where it has a mushroom at the same pixel, else the day colour lifted."""
    night = place_c(make(night_src, 48 / night_src.shape[1], mode="quant", n=20), 48, FH)
    dx, dy = align_offset(ring, night)
    night = np.roll(np.roll(night, dy, 0), dx, 1)
    day_m = shroom_mask(ring)
    out = layer(ring, day_m)
    lifted = ring[..., :3].astype(float) * .7 + np.array([255, 240, 200]) * .3
    out[day_m, :3] = np.clip(lifted[day_m], 0, 255).astype(np.uint8)
    both = day_m & shroom_mask(night)
    out[both, :3] = night[both, :3]
    return out


HUB = (263, 296)          # wheel hub in the first mill drawing (box-relative source px)
SPOKE_R = (66, 76)        # inner rim (spoke area) half-axes, source px


def turn_wheel(base, rot):
    """The wheel's spokes turned by `rot` degrees (8 spokes: 45 deg period). Every pixel of the
    spoke area is taken from the clean upper-left sector (90..135 deg) at the same radius, so the
    spokes stay identical in every frame; the stone pier in front and the rim stay as drawn."""
    H, W = base.shape[:2]
    cx, cy = HUB; rx, ry = SPOKE_R
    yy, xx = np.mgrid[:H, :W].astype(float)
    u = (xx + .5 - cx) / rx; v = (yy + .5 - cy) / ry
    r = np.hypot(u, v)
    th = np.degrees(np.arctan2(-v, u))
    phi = np.radians(90 + np.mod(th - rot - 90, 45))
    sx = np.clip(cx + r * np.cos(phi) * rx, 0, W - 1).astype(int)
    sy = np.clip(cy - r * np.sin(phi) * ry, 0, H - 1).astype(int)
    h, s, mx = hue_sat(base[..., :3])
    pier = (s < .22) & (yy > cy + 6) & (base[..., 3] > 0)
    pier = ndimage.binary_opening(pier, iterations=2)
    area = (r < 1) & ~pier & (base[..., 3] > 0)
    out = base.copy()
    out[area] = base[sy[area], sx[area]]
    return out


def mill_frames(rgba, rows):
    """The three drawings have the same wheel (only water drops differ), so the turning is made
    from the first drawing: spokes at 0, 15 and 30 degrees, a seamless loop."""
    x0, y0, x1, y1 = obj_box(rows, (250, 600))
    base = rgba[y0:y1, x0:x1].copy()
    frames = []
    for rot in (0, 15, 30):
        f = make(clean(turn_wheel(base, rot)), S_BLD, speck=4)
        frames.append(place_c(f, 96, 96))
    return frames


# ================================================================ v03_05_cave.jpg
S_ORE = 16 / 206


def cave():
    src = "v03_05_cave.jpg"
    img, rgba, rows = sheet(src)
    r0 = rows[0]
    names = ["ore-copper-1", "ore-copper-2", "ore-iron-1", "ore-iron-2", "ore-coal-1", "ore-coal-2"]
    for i, nm in enumerate(names):
        o = make(clean(cut(rgba, r0[i])), S_ORE, mode="quant", n=14)
        emit(f"{CAVE}/{nm}", place_c(o, 16, 16), "sprite", f"{src} #{i}", "ore scale")
    lights = {}
    for i, nm in ((6, "crystal-1"), (7, "crystal-2")):
        o = clean(cut(rgba, r0[i]), hmax=345)
        o = drop_halo(o)
        spr = place_c(make(o, S_ORE, mode="quant", n=14), 16, 16)
        light = layer(spr, crystal_mask(spr))
        emit(f"{CAVE}/{nm}", spr, "sprite", f"{src} #{i}", "ore scale; glow halo dropped")
        emit(f"{CAVE}/{nm}.light", light, "light", f"{src} #{i}", "bright crystal pixels")
        lights[nm] = light
    rs = clean(cut(rgba, r0[8]))
    emit(f"{CAVE}/rock-small", place_c(make(rs, 16 / rs.shape[1], mode="quant", n=12), 16, 16),
         "sprite", f"{src} #8", "own scale (fills 16 px wide)")
    rk = clean(cut(rgba, r0[9]))
    emit(f"{CAVE}/rock", place_c(make(rk, 24 / rk.shape[1], mode="quant", n=12), 24, 24),
         "sprite", f"{src} #9", "own scale (fills 24 px wide)")

    # --- row 2: each fitted into its requested box
    r1 = rows[1]
    for i, (nm, W, H) in enumerate([("stalagmite", 16, 32), ("stalagmites", 16, 16), ("ladder-down", 16, 16),
                                    ("rope-ladder", 16, 32), ("mine-beam", 32, 32), ("minecart", 24, 16),
                                    ("glow-mushrooms", 16, 16)]):
        o = clean(cut(rgba, r1[i]), hmax=345)
        if nm == "glow-mushrooms":
            o = drop_halo(o)
        s = min(W / o.shape[1], H / o.shape[0])
        spr = place_c(make(o, s, mode="quant", n=14, cut_=.4 if nm == "rope-ladder" else .45), W, H)
        emit(f"{CAVE}/{nm}", spr, "sprite", f"{src} #{10 + i}", f"fitted into {W}x{H} (scale {s:.4f})")
        if nm == "glow-mushrooms":
            light = layer(spr, cyan_mask(spr))
            emit(f"{CAVE}/{nm}.light", light, "light", f"{src} #{10 + i}", "glowing caps")
            lights[nm] = light

    # --- row 3: furnace (unlit + 3 lit frames on the unlit body) and the cracked wall
    r2 = [bx for bx in rows[2] if (bx[2] - bx[0]) > 100]
    unlit_src = clean(cut(rgba, r2[0]))
    s_f = min(32 / unlit_src.shape[1], 48 / unlit_src.shape[0])
    furnace, lit_frames, lit_lights = furnace_frames(rgba, r2, s_f)
    emit(f"{CAVE}/furnace", furnace, "sprite", f"{src} #17", f"scale {s_f:.4f}")
    emit(f"{CAVE}/furnace-lit", np.concatenate(lit_frames, 1), "sheet", f"{src} #18-#20",
         "3 frames; body from the unlit drawing, fire from each lit drawing; smoke left out", frames=3)
    emit(f"{CAVE}/furnace-lit.light", np.concatenate(lit_lights, 1), "light", f"{src} #18-#20",
         "fire pixels only", frames=3)
    lights["furnace-lit"] = lit_lights

    wall = clean(cut(rgba, r2[4]))
    hh, ww = wall.shape[:2]
    x0 = (ww - hh) // 2
    sq = wall[:, x0:x0 + hh]
    wspr = make(sq, 0, size=(32, 32), mode="quant", n=14, line=.35)
    emit(f"{CAVE}/wall-crack", wspr, "sprite", f"{src} #21",
         "central square of the cracked wall chunk (crack kept), 32x32 wall piece")
    return lights


def drop_halo(o):
    """Glow halo: semi-transparent light pixels around the object -> out (keep solid core)."""
    out = o.copy()
    a = o[..., 3]
    out[..., 3] = np.where(a > 200, 255, 0).astype(np.uint8)
    return trim(cut(out, (0, 0, out.shape[1], out.shape[0]), pad=0, keep_min=.05))


def crystal_mask(spr):
    c = spr[..., :3].astype(int)
    return (spr[..., 3] > 0) & (c[..., 2] > c[..., 0] + 15) & (lum_of(spr) > 120)


def cyan_mask(spr):
    c = spr[..., :3].astype(int)
    return (spr[..., 3] > 0) & (c[..., 2] > c[..., 0] + 25) & (c[..., 1] > c[..., 0] + 15) & (lum_of(spr) > 110)


def fire_mask(spr, region):
    """Flames and glowing embers: warm, bright pixels inside the arch."""
    c = spr[..., :3].astype(int)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    return region & (spr[..., 3] > 0) & (R > 150) & (R > B + 70) & (lum_of(spr) > 95)


def furnace_frames(rgba, r2, s):
    """Unlit body for every frame; inside the arch, the pixels of each lit drawing."""
    def src_crop(bx):
        x0, y0, x1, y1 = bx
        return rgba[y0:y1, x0:x1].copy()
    unlit_c = src_crop(r2[0])
    H = unlit_c.shape[0]
    lits = []
    for bx in r2[1:4]:
        c = src_crop(bx)
        c = c[-H:]                              # drop the smoke above the chimney top
        lits.append(c)
    w = min(unlit_c.shape[1], *(c.shape[1] for c in lits))
    unlit_c = unlit_c[:, :w]
    # arch opening in the unlit drawing: dark pixels in the lower-middle area
    L = lum_of(unlit_c)
    yy, xx = np.mgrid[:H, :w]
    zone = (yy > H * .52) & (yy < H * .9) & (xx > w * .25) & (xx < w * .75)
    inside = ndimage.binary_fill_holes(ndimage.binary_closing(zone & (L < 70), iterations=3))
    hole = ndimage.binary_dilation(inside, iterations=3) & zone
    frames, lights = [], []
    us = make(clean(unlit_c), s)
    unlit = place_c(us, 32, 48)
    # game pixel -> source pixel (clean() trims to the opaque box), to map the arch into the sprite
    kp = kill_purple(unlit_c)[..., 3] > 0
    ty0, tx0 = np.nonzero(kp)[0].min(), np.nonzero(kp)[1].min()
    gx0, gy0 = (32 - us.shape[1]) // 2, 48 - us.shape[0]
    gy, gx = np.mgrid[:48, :32]
    sx = np.clip(((gx - gx0 + .5) / s + tx0).astype(int), 0, w - 1)
    sy = np.clip(((gy - gy0 + .5) / s + ty0).astype(int), 0, H - 1)
    fire_zone = inside[sy, sx] & (unlit[..., 3] > 0)          # the opening itself: fire lives here
    region = ndimage.binary_dilation(fire_zone, iterations=1)   # replaced from the lit drawings
    region &= unlit[..., 3] > 0
    for c in lits:
        c = c[:, :w]
        best = (1e18, 0, 0)
        for dy in range(-6, 7):
            for dx in range(-6, 7):
                sh = np.roll(np.roll(c, dy, 0), dx, 1)
                d = np.abs(sh[:, :, :3].astype(int) - unlit_c[:, :, :3].astype(int))[~zone].mean()
                if d < best[0]:
                    best = (d, dx, dy)
        sh = np.roll(np.roll(c, best[2], 0), best[1], 1)
        comp = unlit_c.copy()
        comp[hole] = sh[hole]
        fl = place_c(make(clean(comp), s, mode="quant", n=20, line=0), 32, 48)
        f = unlit.copy()
        m = region & (fl[..., 3] > 0)
        f[m] = fl[m]
        frames.append(f)
        lights.append(layer(f, fire_mask(f, fire_zone)))
        print(f"  furnace frame offset {best[1:]}")
    return unlit, frames, lights


# ================================================================ main
def main():
    os.makedirs(HERE_P, exist_ok=True)
    os.makedirs(os.path.dirname(MANI), exist_ok=True)
    pl = places()
    cv = cave()
    for rel, arr in OUT.items():
        save(arr, rel + ".png")
        print(f"{rel}: {arr.shape[1]}x{arr.shape[0]}")
    json.dump(MANIFEST, open(MANI, "w"), indent=1)

    farmer = farmer_frame()
    g = lambda k: OUT[k]
    # places board: farmer first, then everything; lit versions on a dark board
    items = [farmer] + [g(f"{PLACES}/{n}") for n in
                        ("troita", "stana", "mill-ruin")] + [g(f"{PLACES}/mill")[:, i * 96:(i + 1) * 96] for i in range(3)] + \
            [g(f"{PLACES}/{n}") for n in ("bridge-broken", "bridge", "oak-ancient", "fairy-ring", "watchtower",
                                          "camp", "cave-entrance", "chest-old", "dig-spot", "signpost", "trail-marker")]
    board(items, os.path.join(HERE_P, "v03_places_places.png"), scale=4)
    dark = [farmer, g(f"{PLACES}/troita"), lit(g(f"{PLACES}/troita"), pl["troita"]), pl["troita"],
            g(f"{PLACES}/fairy-ring"), lit(g(f"{PLACES}/fairy-ring"), pl["fairy-ring"]), pl["fairy-ring"]]
    board(dark, os.path.join(HERE_P, "v03_places_places_lights.png"), scale=6, bg=(30, 30, 50))

    citems = [farmer] + [g(k) for k in OUT if k.startswith(CAVE) and not k.endswith(".light")
                         and "furnace-lit" not in k]
    citems += [g(f"{CAVE}/furnace-lit")[:, i * 32:(i + 1) * 32] for i in range(3)]
    board(citems, os.path.join(HERE_P, "v03_places_cave.png"), scale=5, bg=(70, 62, 58))
    cdark = [farmer]
    for nm in ("crystal-1", "crystal-2", "glow-mushrooms"):
        cdark += [g(f"{CAVE}/{nm}"), lit(g(f"{CAVE}/{nm}"), cv[nm]), cv[nm]]
    for i in range(3):
        f = g(f"{CAVE}/furnace-lit")[:, i * 32:(i + 1) * 32]
        cdark += [lit(f, cv["furnace-lit"][i]), cv["furnace-lit"][i]]
    board(cdark, os.path.join(HERE_P, "v03_places_cave_lights.png"), scale=6, bg=(30, 30, 50))


if __name__ == "__main__":
    main()
