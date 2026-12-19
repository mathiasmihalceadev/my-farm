"""v0.3 asset pass, group `items`: icons, fish, cooking, bees and UI pieces from the Gemini sheets.

Run from this folder:  python3 import_v03_items.py
Sources (source/): v03_06_icons.jpg, v03_07_fish.jpg, v03_10_cooking.jpg, v03_10_cooking_old.jpg,
                   v03_08_bees.jpg, v03_11b_ui.jpg
Writes (public/assets/): items/*.png (16x16 icons), sprites/fx/{bobber,splash,fish-shadow}.png,
  sprites/cooking/*.png (+ .light.png), sprites/decor/table-kitchen.png, sprites/bees/*.png,
  ui/{alert,dialog,nameplate,...}.png; previews in preview/v03_items_<sheet>.png and the manifest
  manifests/v03_items.json.

Pipeline (see V03_ASSET_BRIEF.md): soft magenta key (import_characters.key2) + demagenta on the edge,
one scale per row/group, block "mode" resample (each game pixel takes the most common colour of its
source block, crisp for small icons), colours snapped to the shared palette or, where the palette
loses colours (blues, silvers, glows), quantized per sprite; then the selective dark-brown outline.
"""
import json, os
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

import common
from common import (ASSETS, HERE, OUTLINE, load, key, components, crop, snap, palette, board, save)
from import_characters import key2, use_palette, resize_mid, lum
from import_nature import demagenta

PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v03_items.json")
MAN = []                                     # manifest entries
FARMER = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "farmer.png")).convert("RGBA"))[:32, :32].copy()


# ================================================================= helpers
def trim(o):
    ys, xs = np.nonzero(o[..., 3])
    return o[ys.min():ys.max() + 1, xs.min():xs.max() + 1] if len(ys) else o


def keep_big(o, frac=.08, min_px=0):
    """Drop separate specks (flying bees, stray glow) smaller than frac of the biggest part."""
    a = o[..., 3] > 100
    lab, n = ndimage.label(a)
    if n <= 1: return o
    sizes = ndimage.sum(a, lab, range(1, n + 1))
    keep = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s >= max(min_px, sizes.max() * frac)])
    out = o.copy(); out[~keep] = 0
    return trim(out)


def own_colours(rgb, k):
    """Median-cut palette of the sprite's own colours (k entries)."""
    px = rgb.reshape(-1, 3).astype(np.uint8)
    if len(px) == 0: return np.zeros((1, 3))
    im = Image.fromarray(px[None, :, :], "RGB").quantize(k, method=Image.MEDIANCUT, dither=Image.NONE)
    pal = np.array(im.getpalette()[:3 * k], float).reshape(-1, 3)
    used = np.unique(np.asarray(im))
    return pal[used]


def nearest(rgb, P):
    w = np.array([.3, .59, .11]) * 3
    flat = rgb.reshape(-1, 3).astype(float)
    out = np.empty_like(flat)
    for i in range(0, len(flat), 20000):
        d = (((flat[i:i + 20000, None, :] - P[None]) ** 2) * w).sum(-1)
        out[i:i + 20000] = P[d.argmin(1)]
    return out.reshape(rgb.shape)


def outline(o, strength=.7, pal=None):
    """Selective outline: outermost opaque pixels darkened towards the dark brown, bottom/right
    stronger than top/left. Colours re-snapped to `pal` when given."""
    a = o[..., 3] > 0
    p = np.pad(a, 1)
    hard = a & (~p[2:, 1:-1] | ~p[1:-1, 2:])
    soft = a & (~p[:-2, 1:-1] | ~p[1:-1, :-2]) & ~hard
    c = o[..., :3].astype(float)
    c[hard] = c[hard] * (1 - strength) + OUTLINE * strength
    c[soft] = c[soft] * (1 - strength * .45) + OUTLINE * strength * .45
    out = o.copy()
    if pal is not None:
        c = nearest(c, np.vstack([pal, OUTLINE[None].astype(float)]))
    out[..., :3] = np.clip(c, 0, 255).astype(np.uint8)
    return out


def fit(obj, scale=None, size=None, cut=.45, colours="auto", k=14, thr=13.0, line=.7,
        sharpen=True, method="mode", sx=None, sy=None, purple_ok=False):
    """Resample a keyed object (soft alpha) to game pixels.
    scale: one factor; size=(w, h): fit inside (aspect kept); sx/sy: separate factors.
    colours: 'palette' | 'own' | 'hybrid' (= 'auto': the sprite's own k colours, each replaced by the
    nearest shared-palette colour when that is closer than thr, so palette colours are used where they
    keep the look and the sprite's own where the palette would lose them).
    method: 'mode' (most common colour of the block) or 'mean' (mean of its brighter 70 %)."""
    oh, ow = obj.shape[:2]
    if size is not None:
        scale = min(size[0] / ow, size[1] / oh)
    sx = sx or scale; sy = sy or scale
    nw, nh = max(1, int(round(ow * sx))), max(1, int(round(oh * sy)))
    im = Image.fromarray(obj, "RGBA")
    if sharpen: im = im.filter(ImageFilter.UnsharpMask(radius=1.5, percent=70, threshold=2))
    o = np.asarray(im).astype(float)
    a = o[..., 3] / 255
    opaque = a > .5
    rgb = o[..., :3]
    if colours == "auto":
        colours = "hybrid"
    if colours == "palette":
        pal = palette()
        q = snap(rgb)
    else:
        pal = own_colours(rgb[opaque], k)
        if not purple_ok:                          # magenta-cast colours (shadows in holes): cast removed
            mc = np.clip(np.minimum(pal[:, 0] - pal[:, 1], pal[:, 2] - pal[:, 1]), 0, None)
            mc = np.where((mc > 8) & (pal[:, 0] > .75 * pal[:, 2]), mc, 0)
            pal = pal.copy(); pal[:, 0] -= mc; pal[:, 2] -= mc
        if colours == "hybrid":                    # own colours, each moved to the shared palette when close
            sp = snap(pal[None]).astype(float)[0]
            d = np.sqrt((((pal - sp) ** 2) * np.array([.3, .59, .11]) * 3).sum(-1))
            pal = np.where((d < thr)[:, None], sp, pal)
        q = nearest(rgb, pal).astype(np.uint8)
    keyv = (q[..., 0].astype(np.int64) << 16) | (q[..., 1].astype(np.int64) << 8) | q[..., 2]
    xs = np.linspace(0, ow, nw + 1).round().astype(int)
    ys = np.linspace(0, oh, nh + 1).round().astype(int)
    out = np.zeros((nh, nw, 4), np.uint8)
    L = lum(rgb)
    for j in range(nh):
        for i in range(nw):
            ba = a[ys[j]:ys[j + 1], xs[i]:xs[i + 1]]
            if ba.size == 0 or ba.mean() < cut: continue
            m = opaque[ys[j]:ys[j + 1], xs[i]:xs[i + 1]]
            if not m.any(): continue
            if method == "mode":
                vals, cnt = np.unique(keyv[ys[j]:ys[j + 1], xs[i]:xs[i + 1]][m], return_counts=True)
                v = vals[cnt.argmax()]
                out[j, i, :3] = [(v >> 16) & 255, (v >> 8) & 255, v & 255]
            else:
                px = rgb[ys[j]:ys[j + 1], xs[i]:xs[i + 1]][m]
                l = L[ys[j]:ys[j + 1], xs[i]:xs[i + 1]][m]
                c = px[l >= np.quantile(l, .3)].mean(0)
                out[j, i, :3] = nearest(c[None], pal)[0]
            out[j, i, 3] = 255
    if line:
        out = outline(out, line, pal)
    return out, colours


def unpink(o, reds=True):
    """No pink or purple on the edge: pixels in the outer two rings that are magenta-ish, or the
    crimson that demagenta leaves of a magenta fringe, become the outline colour.
    reds=False keeps crimson (objects that really are raspberry-red at the edge)."""
    a = o[..., 3] > 0
    ring = a & ~ndimage.binary_erosion(a, iterations=2, border_value=0)
    c = o[..., :3].astype(int)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    pink = (np.minimum(R, B) - G > 25) & (B > .4 * R) & (R > .75 * B)      # not blue-purples
    if reds:
        pink |= (R > G + 70) & (B > G + 15) & (R > B + 40)
    bad = ring & pink
    out = o.copy()
    out[bad, :3] = OUTLINE
    return out, int(bad.sum())


def centred(o, W, H):
    out = np.zeros((H, W, 4), np.uint8)
    o = trim(o)
    oh, ow = o.shape[:2]
    if ow > W or oh > H:
        raise ValueError(f"object {ow}x{oh} does not fit {W}x{H}")
    y0, x0 = (H - oh) // 2, (W - ow) // 2
    out[y0:y0 + oh, x0:x0 + ow] = o
    return out


def bottom(o, W, H, cx=None):
    """Bottom-centre anchor; cx: the object's column that goes on the canvas centre."""
    out = np.zeros((H, W, 4), np.uint8)
    oh, ow = o.shape[:2]
    if cx is None: cx = ow / 2
    x0 = int(round(W / 2 - cx)); y0 = H - oh
    if x0 < 0 or x0 + ow > W or y0 < 0:
        raise ValueError(f"object {ow}x{oh} (cx {cx}) does not fit {W}x{H}")
    out[y0:, x0:x0 + ow] = o
    return out


KEEP_RED = {"items/dish.raspberry-pie.png", "items/dish.blueberry-jam.png", "items/relic.figurine.png"}


def write(rgba, rel, kind, source, notes="", frames=None):
    rgba, n_pink = unpink(rgba, rel not in KEEP_RED) if kind != "light" else (rgba, 0)
    if n_pink: print(f"  {rel}: {n_pink} pink edge px -> outline")
    save(rgba, rel)
    e = {"file": rel, "kind": kind, "size": [int(rgba.shape[1] // (frames or 1)), int(rgba.shape[0])],
         "source": source}
    if frames: e["frames"] = frames
    if notes: e["notes"] = notes
    MAN.append(e)
    return rgba


def row_scale(objs, fill=14, cap=15):
    """One scale per icon row: the median object fills `fill` px, none exceeds `cap`."""
    dims = [max(o.shape[:2]) for o in objs]
    return min(fill / float(np.median(dims)), cap / max(dims))


def sheet_rows(name, min_area=150, merge=6):
    src = load(name)
    return src, key2(src), components(key(src), min_area=min_area, merge=merge)


def region(rgba, box, pad=4):
    """Object inside a box (x0, y0, x1, y1), trimmed."""
    x0, y0, x1, y1 = box
    return trim(rgba[max(0, y0 - pad):y1 + pad, max(0, x0 - pad):x1 + pad].copy())


PURPLE_OK = {"dish.blueberry-jam"}          # really purple: only the edge is demagenta'd


def prep(o, name=None):
    """Magenta cast removed after the soft key: fully on the edge, lightly inside (JPEG chroma bleed
    turns whites and greys lavender)."""
    return demagenta(o, dist=3, k_in=0 if name in PURPLE_OK else .6, cap=20)


def preview(items, name, scale=5, bg=(98, 140, 60), per_row=8):
    """common.board with the farmer first; long sets are wrapped into rows (one grid image)."""
    if isinstance(items[0], list):                      # explicit rows
        rows = [[FARMER] + items[0]] + items[1:]
    else:
        items = [FARMER] + items
        rows = [items[i:i + per_row] for i in range(0, len(items), per_row)]
    pad = 4
    W = max(sum(i.shape[1] + pad for i in r) for r in rows)
    lines = []
    for r in rows:
        H = max(i.shape[0] for i in r)
        line = np.zeros((H + pad, W, 4), np.uint8)
        x = 0
        for i in r:
            line[H - i.shape[0]:H, x:x + i.shape[1]] = i; x += i.shape[1] + pad
        lines.append(line)
    board([np.concatenate(lines, 0)], os.path.join(PREVIEW, f"v03_items_{name}.png"), scale=scale, bg=bg)


def icon_set(rgba, boxes, names, folder, source, fill=14, cap=15, transpose=(), notes=None, per=None, **kw):
    """A row of 16x16 icons with one shared scale."""
    objs = [prep(crop(rgba, b, pad=4), n) for b, n in zip(boxes, names)]
    objs = [np.ascontiguousarray(np.transpose(o, (1, 0, 2))) if n in transpose else o for o, n in zip(objs, names)]
    s = row_scale(objs, fill, cap)
    out = []
    for o, n, b in zip(objs, names, boxes):
        f, mode = fit(o, s, **{**kw, **((per or {}).get(n, {}))})
        ic = centred(f, 16, 16)
        nt = f"scale {s:.4f}, colours {mode}" + (", transposed (head top-right like the other tools)" if n in transpose else "")
        if notes and n in notes: nt += "; " + notes[n]
        out.append(write(ic, f"{folder}/{n}.png", "icon", f"{source} ({b[0]},{b[1]})", nt))
    return out, s


def read_icon(n):
    """An existing icon, for side-by-side comparison in the previews."""
    return np.asarray(Image.open(os.path.join(ASSETS, "items", n + ".png")).convert("RGBA"))


# ================================================================= v03_06_icons.jpg
def icons():
    _, rgba, rows = sheet_rows("v03_06_icons.jpg")
    assert [len(r) for r in rows] == [5, 5, 9, 11], [len(r) for r in rows]
    T = ["hoe", "axe", "pickaxe", "watering-can", "scythe"]
    out = []
    for metal, row in (("copper", rows[0]), ("iron", rows[1])):
        names = [f"tool.{t}-{metal}" for t in T]
        o, _ = icon_set(rgba, row, names, "items", "v03_06_icons.jpg", transpose=(names[0],))
        out.append(o)
    o, _ = icon_set(rgba, rows[2], ["item.ore-copper", "item.ore-iron", "item.coal", "item.quartz", "item.bar-copper",
                                    "item.bar-iron", "item.plank-beech", "item.brick", "item.flour"],
                    "items", "v03_06_icons.jpg",
                    per={"item.ore-copper": dict(method="mean"), "item.ore-iron": dict(method="mean")})
    out.append(o)
    o, _ = icon_set(rgba, rows[3], ["item.map-piece-1", "item.map-piece-2", "item.map-piece-3", "item.map-piece-4",
                                    "item.map-full", "item.key-old", "item.journal", "relic.ring", "relic.figurine",
                                    "relic.coin", "relic.bracelet"], "items", "v03_06_icons.jpg")
    out.append(o)
    out[0] = out[0] + [read_icon(n) for n in ("tool.hoe", "tool.axe", "tool.pickaxe", "tool.watering-can", "tool.scythe")]
    preview(out, "icons", scale=6)


# ================================================================= v03_07_fish.jpg
FISH = ["fish.crucian-carp", "fish.bream", "fish.perch", "fish.carp", "fish.pike", "fish.trout", "fish.chub",
        "fish.barbel", "fish.grayling", "fish.catfish", "fish.catfish-legendary", "junk.boot", "junk.algae"]
# row 3 regions (x0, x1) on the sheet, y from 990 to 1260
FISH_R3 = dict(bobber1=(60, 300), bobber2=(380, 600), splash1=(700, 900), splash2=(1000, 1260),
               splash3=(1300, 1600), shadow=(1640, 1900), alert=(2040, 2150), rod=(2280, 2560))


def r3(rgba, k):
    x0, x1 = FISH_R3[k]
    return trim(rgba[990:1260, x0:x1].copy())


WATER = np.array([(62, 112, 168), (104, 160, 212), (166, 208, 238), (232, 246, 252)], float)


def water_ramp(o):
    """Recolour by lightness onto 4 water blues (JPEG leaves the small drops purple)."""
    out = o.copy()
    a = o[..., 3] > 0
    L = lum(o[..., :3].astype(float))
    if not a.any(): return out
    lv = np.digitize(L, np.quantile(L[a], [.2, .5, .8]))
    out[..., :3] = WATER[lv].astype(np.uint8)
    out[~a] = 0
    return out


def fish():
    _, rgba, rows = sheet_rows("v03_07_fish.jpg")
    assert [len(r) for r in rows[:2]] == [7, 6], [len(r) for r in rows]
    out = []
    o, _ = icon_set(rgba, rows[0], FISH[:7], "items", "v03_07_fish.jpg row 1")
    out += o
    o, _ = icon_set(rgba, rows[1], FISH[7:], "items", "v03_07_fish.jpg row 2")
    out += o
    preview(out, "fish", scale=6)

    fx = []
    # bobber: 2 frames 8x8, one scale, the float centred on its body column
    b = [prep(r3(rgba, "bobber1")), prep(r3(rgba, "bobber2"))]
    s = 8 / max(max(x.shape[:2]) for x in b)
    fr = [fit(x, s, colours="own", k=10, line=.5, cut=.4)[0] for x in b]
    sheet = np.concatenate([centred(f, 8, 8) for f in fr], 1)
    fx.append(write(sheet, "sprites/fx/bobber.png", "sheet", "v03_07_fish.jpg row 3 #1-2",
                    f"2 frames 8x8, scale {s:.4f}", frames=2))
    # splash: 3 frames 16x16, one scale, bottom-centred (the ring sits on the water line)
    sp = [demagenta(r3(rgba, k), k=1, dist=99, cap=90) for k in ("splash1", "splash2", "splash3")]
    s = 16 / max(max(x.shape[:2]) for x in sp)
    fr = [water_ramp(fit(x, s, colours="own", k=8, line=0, cut=.35)[0]) for x in sp]
    sheet = np.concatenate([bottom(trim(f), 16, 16) for f in fr], 1)
    fx.append(write(sheet, "sprites/fx/splash.png", "sheet", "v03_07_fish.jpg row 3 #3-5",
                    f"3 frames 16x16, scale {s:.4f}, no outline (water)", frames=3))
    # fish shadow: solid dark silhouette 16x8
    sh = prep(r3(rgba, "shadow"))
    f, _ = fit(sh, size=(16, 8), colours="own", k=4, line=0, cut=.45)
    f[f[..., 3] > 0, :3] = (32, 21, 13)
    fx.append(write(centred(f, 16, 8), "sprites/fx/fish-shadow.png", "sprite", "v03_07_fish.jpg row 3 #6",
                    "solid #20150d silhouette; the game draws it translucent"))
    # alert "!": 8x16
    al = prep(r3(rgba, "alert"))
    f, _ = fit(al, size=(8, 16), colours="own", k=6, line=.5, cut=.4)
    fx.append(write(centred(f, 8, 16), "ui/alert.png", "ui", "v03_07_fish.jpg row 3 #7"))
    # good fishing rod icon
    rod = prep(r3(rgba, "rod"))
    f, mode = fit(rod, 14 / max(rod.shape[:2]), colours="own", k=12, cut=.35)
    f = centred(keep_big(f, .2), 16, 16)
    # the thin line is lost at 16 px: draw it again, 1 px, from the tip straight down, with a hook
    ys, xs = np.nonzero(f[..., 3])
    tip = min(zip(ys, xs), key=lambda p: (p[0], -p[1]))
    x = min(15, tip[1] + 1)
    for y in range(tip[0] + 1, 13):
        if f[y, x, 3] == 0: f[y, x] = (226, 226, 214, 255)
    f[13, x] = (150, 163, 178, 255); f[13, x - 1] = (150, 163, 178, 255)
    fx.append(write(f, "items/tool.fishing-rod-good.png", "icon", "v03_07_fish.jpg row 3 #8",
                    f"colours {mode}; the fishing line is redrawn 1 px wide (lost when scaled)"))
    preview(fx, "fish_fx", scale=6, bg=(46, 92, 128))


# ================================================================= v03_10_cooking.jpg (+ old sheet)
FIRE = np.array([(196, 64, 22), (238, 124, 30), (250, 192, 58), (255, 238, 164)], float)


def fire_src(o):
    """Flame pixels on the source: bright, saturated yellow-orange (bricks and logs are darker)."""
    c = o[..., :3].astype(int)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    m = (o[..., 3] > 127) & (R > 225) & (G > 95) & (R - B > 80) & (G - B > 30)
    return ndimage.binary_opening(m, iterations=1)


def with_fire(src, fitted, cut=.3):
    """Paint the flames of `src` onto its fitted sprite (same block grid as fit()) with a 4-tone fire
    ramp: the mode resample turns small flames dull. Returns (sprite, fire mask)."""
    m = fire_src(src)
    oh, ow = src.shape[:2]
    nh, nw = fitted.shape[:2]
    xs = np.linspace(0, ow, nw + 1).round().astype(int)
    ys = np.linspace(0, oh, nh + 1).round().astype(int)
    L = lum(src[..., :3].astype(float))
    out = fitted.copy()
    mask = np.zeros((nh, nw), bool)
    for j in range(nh):
        for i in range(nw):
            bm = m[ys[j]:ys[j + 1], xs[i]:xs[i + 1]]
            if bm.size == 0 or bm.mean() < cut: continue
            l = L[ys[j]:ys[j + 1], xs[i]:xs[i + 1]][bm].mean()
            out[j, i, :3] = FIRE[int(np.digitize(l, [150, 185, 220]))]
            out[j, i, 3] = 255
            mask[j, i] = True
    lab, n = ndimage.label(mask)                       # lone sparks: back to the plain fit
    big = max([(lab == k).sum() for k in range(1, n + 1)] or [0])
    for k in range(1, n + 1):
        if (lab == k).sum() < max(3, big * .25):
            mask[lab == k] = False; out[lab == k] = fitted[lab == k]
    return out, mask


def base_cx(o, rows=6):
    """Centre column of the bottom rows (the stone ring / oven base): frames are aligned on it."""
    a = o[-rows:, :, 3] > 0
    xs = np.nonzero(a)[1]
    return (xs.min() + xs.max() + 1) / 2 if len(xs) else o.shape[1] / 2


def cooking():
    _, rgba, rows = sheet_rows("v03_10_cooking.jpg")
    rows = [r for r in rows if len(r) > 1]                  # drop the lone smoke puff
    assert [len(r) for r in rows] == [9, 11, 12], [len(r) for r in rows]
    r1 = [prep(crop(rgba, b, pad=4)) for b in rows[0]]
    # smoke above the lit ovens: cut at the height of the unlit oven's chimney top
    oven_h = r1[6].shape[0]
    for i in (7, 8):
        r1[i] = trim(r1[i][r1[i].shape[0] - oven_h - 2:])
    for i in range(len(r1)):
        r1[i] = keep_big(r1[i], .02)
    s = 32 / max(r1[6].shape[:2])                           # clay oven fits 32x32
    F, FM = [], []
    for i, o in enumerate(r1):
        f = fit(o, s, colours="own", k=20, cut=.45)[0]
        f, m = with_fire(o, f) if i not in (0, 6) else (f, np.zeros(f.shape[:2], bool))
        F.append(f); FM.append(m)
    cv = []
    def frames(idx, W, H, name, n_src, light=False):
        fr, lt = [], []
        for i in idx:
            ys, xs = np.nonzero(F[i][..., 3])
            sl = (slice(ys.min(), ys.max() + 1), slice(xs.min(), xs.max() + 1))
            f = F[i][sl]
            l = np.zeros_like(f); l[FM[i][sl]] = f[FM[i][sl]]
            cx = base_cx(f)
            fr.append(bottom(f, W, H, cx)); lt.append(bottom(l, W, H, cx))
        sheet = np.concatenate(fr, 1)
        nfr = len(idx) if len(idx) > 1 else None
        cv.append(write(sheet, f"sprites/cooking/{name}.png", "sheet" if nfr else "sprite",
                        f"v03_10_cooking.jpg row 1 {n_src}", f"scale {s:.4f} (oven 32 px tall)", frames=nfr))
        if light:
            L = np.concatenate(lt, 1)
            cv.append(write(L, f"sprites/cooking/{name}.light.png", "light", f"v03_10_cooking.jpg row 1 {n_src}",
                            "fire pixels only", frames=nfr))
    frames([0], 32, 32, "campfire", "#1")
    frames([1, 2], 32, 32, "campfire-lit", "#2-3", light=True)
    frames([3, 4], 32, 48, "campfire-pot", "#4-5", light=True)
    frames([5], 32, 32, "spit-roast", "#6")
    frames([6], 32, 32, "oven", "#7")
    frames([7, 8], 32, 32, "oven-lit", "#8-9", light=True)
    preview(cv, "cooking_stations", scale=5)

    # row 2: kitchen table (decor) + kitchen icons
    r2 = rows[1]
    table = prep(crop(rgba, r2[2], pad=4))
    f, mode = fit(table, size=(32, 24), colours="auto", k=16)
    kt = [write(bottom(trim(f), 32, 24), "sprites/decor/table-kitchen.png", "sprite",
                "v03_10_cooking.jpg row 2 #3", f"colours {mode}; the bowl drawn on it is kept")]
    names = ["kitchen.cutting-board", "kitchen.cutting-board-veg", None, "kitchen.dough", "kitchen.bread-peel",
             "food.bread", "item.flour-sack", "kitchen.jug", "item.firewood", "kitchen.pan", "kitchen.mortar"]
    boxes = [b for b, n in zip(r2, names) if n and n != "item.flour-sack"]
    nn = [n for n in names if n and n != "item.flour-sack"]
    o, _ = icon_set(rgba, boxes, nn, "items", "v03_10_cooking.jpg row 2")
    kt += o
    preview(kt, "cooking_kitchen", scale=6)

    dishes = ["dish.grilled-fish", "dish.skewer", "dish.fish-soup", "dish.mushroom-stew", "dish.polenta",
              "dish.sarmale", "dish.roast", "dish.honey-pie", "dish.blueberry-jam", "dish.herbal-tea",
              "dish.porridge", "dish.roast-chicken"]
    o, s3 = icon_set(rgba, rows[2], dishes, "items", "v03_10_cooking.jpg row 3",
                     per={"dish.blueberry-jam": dict(method="mean", purple_ok=True)})
    preview(o + cooking_old(), "cooking_dishes", scale=6)


def key_glow(img, box):
    """Old sheet: the objects sit in a soft pink glow that also tints them. The object is what its dark
    outline encloses (the glow outside it is dropped whole); inside, the magenta cast is removed and the
    remaining low-alpha pixels are dropped."""
    x0, y0, x1, y1 = box
    sub = img[y0 - 12:y1 + 12, x0 - 12:x1 + 12]
    m = np.minimum(sub[..., 0], sub[..., 2]) - sub[..., 1]
    solid = ndimage.binary_opening(m < 85, iterations=1)          # glow and background are >= 85
    solid = ndimage.binary_closing(np.pad(solid, 8), iterations=6)[8:-8, 8:-8]
    inside = ndimage.binary_opening(ndimage.binary_fill_holes(solid), iterations=2)
    lab, n = ndimage.label(inside)
    if n > 1:
        inside = lab == (np.argmax(ndimage.sum(inside, lab, range(1, n + 1))) + 1)
    # the plate, bowl and pie slice are convex: take the hull (the pie's magenta-red filling is
    # not enclosed), minus whatever is still clearly background-magenta
    from scipy.spatial import ConvexHull
    from PIL import ImageDraw
    pts = np.argwhere(inside)[:, ::-1]
    hull = pts[ConvexHull(pts).vertices]
    hm = Image.new("L", inside.shape[::-1], 0)
    ImageDraw.Draw(hm).polygon([tuple(map(float, p)) for p in hull], fill=255)
    inside = (np.asarray(hm) > 0) & (m < 150)
    inside = ndimage.binary_opening(inside, iterations=2)
    # peel the glow the hull took in: light, magenta-ish pixels on the border, layer by layer
    glow = (m >= 70) & (lum(sub) > 100)
    for _ in range(12):
        edge = inside & ~ndimage.binary_erosion(inside)
        kill = edge & glow
        if not kill.any(): break
        inside &= ~kill
    inside = ndimage.binary_opening(inside, iterations=1)
    out = np.zeros(sub.shape[:2] + (4,), np.uint8)
    out[..., :3] = sub.astype(np.uint8)
    out[..., 3] = np.where(inside, 255, 0)
    out = demagenta(out, k=1.0, dist=99, cap=70)
    return trim(out)


def cooking_old():
    src = load("v03_10_cooking_old.jpg")
    rows = components(key(src), min_area=150, merge=6)
    row = rows[1]
    assert len(row) == 10, len(row)
    picks = [(1, "dish.fish-brine"), (7, "dish.roasted-hazelnuts"), (9, "dish.raspberry-pie")]
    objs = [key_glow(src, row[i]) for i, _ in picks]
    # sized like the new sheet's dishes: one scale for the three, median fills 14 px
    s = row_scale(objs)
    out = []
    for (i, n), o in zip(picks, objs):
        f, mode = fit(o, s, colours="auto", k=14, purple_ok=n == "dish.raspberry-pie")
        out.append(write(centred(f, 16, 16), f"items/{n}.png", "icon", f"v03_10_cooking_old.jpg row 2 #{i + 1}",
                         f"scale {s:.4f}, colours {mode}; pink glow removed (object = what its dark outline encloses, magenta cast removed inside)"))
    return out


# ================================================================= v03_08_bees.jpg
def bees():
    src = load("v03_08_bees.jpg")
    rgba = key2(src)
    P = lambda box: keep_big(prep(region(rgba, box)), .05)
    out = []
    hive, hive_full = P((77, 417, 256, 728)), P((322, 417, 514, 728))
    s = min(16 / hive.shape[1], 32 / hive.shape[0])
    for o, n, nt in ((hive, "hive", ""), (hive_full, "hive-full", "")):
        f, mode = fit(o, s, colours="own", k=24, method="mean")
        f = trim(f)
        if f.shape[1] > 16:                                 # bees sticking out past the hive's sides
            ys, xs = np.nonzero(f[-6:, :, 3])
            c = (xs.min() + xs.max() + 1) // 2
            f = f[:, max(0, c - 8):c + 8]
        out.append(write(bottom(trim(f), 16, 32, base_cx(trim(f))), f"sprites/bees/{n}.png", "sprite",
                         "v03_08_bees.jpg row 1", f"scale {s:.4f} (shared by both hives), colours {mode}"))
    wild = keep_big(prep(region(rgba, (591, 319, 884, 735))), .05)
    f, mode = fit(wild, size=(32, 48), colours="auto", k=18)
    out.append(write(bottom(trim(f), 32, 48), "sprites/bees/wild-hive.png", "sprite", "v03_08_bees.jpg row 1 #3",
                     f"colours {mode}; floating bees dropped"))
    box = P((967, 571, 1121, 729))
    f, mode = fit(box, size=(16, 16), colours="auto", k=14)
    out.append(write(bottom(trim(f), 16, 16), "sprites/bees/swarm-box.png", "sprite", "v03_08_bees.jpg row 1 #4",
                     f"colours {mode}"))
    tree = P((2006, 119, 2499, 725))
    f, mode = fit(tree, size=(64, 80), colours="own", k=24)
    out.append(write(bottom(trim(f), 64, 80, base_cx(trim(f))), "sprites/bees/tree-acacia.png", "sprite",
                     "v03_08_bees.jpg row 1 #8", f"colours {mode}"))
    preview(out, "bees_sprites", scale=4)

    rows = components(key(src), min_area=150, merge=6)
    r2 = [r for r in rows if len(r) == 8 and r[0][1] > 900][0]
    o, _ = icon_set(rgba, r2, ["honey.acacia", "honey.sunflower", "honey.wildflower", "item.honeycomb",
                               "item.beeswax", "item.candle", "place.swarm-box", "place.hive"],
                    "items", "v03_08_bees.jpg row 2")
    preview(o, "bees_icons", scale=6)


# ================================================================= v03_11b_ui.jpg
def nine(o, W=48, H=48, c=16):
    """Make a 9-slice frame stretch cleanly: the edge cells repeat one column/row along the edge
    (so the border lines are straight), the centre cell is one flat colour."""
    out = o.copy()
    mx, my = W // 2, H // 2
    # top and bottom edges: columns between the corner ornaments copy the centre column
    for y0, y1 in ((0, c), (H - c, H)):
        out[y0:y1, c:W - c] = out[y0:y1, mx:mx + 1]
    for x0, x1 in ((0, c), (W - c, W)):
        out[c:H - c, x0:x1] = out[my:my + 1, x0:x1]
    vals, cnt = np.unique(o[c:H - c, c:W - c].reshape(-1, 4), axis=0, return_counts=True)
    out[c:H - c, c:W - c] = vals[cnt.argmax()]
    return out


def ui_piece(o, **kw):
    kw.setdefault("line", 0)
    kw.setdefault("colours", "auto")
    f, mode = fit(o, **kw)
    return trim(f), mode


def ui():
    src = load("v03_11b_ui.jpg")
    rows = components(key(src), min_area=150, merge=6)
    assert [len(r) for r in rows] == [8, 5, 12], [len(r) for r in rows]
    rgba = key2(src)
    B = lambda b, pad=4: prep(crop(rgba, b, pad=pad))
    out = []
    W = lambda o, n, src_, nt="", frames=None, kind="ui": out.append(
        write(o, f"ui/{n}.png", kind, f"v03_11b_ui.jpg {src_}", nt, frames))

    # dialog and map panels: 48x48, the frame scaled so the panel is 48 px, then made 9-slice clean
    for n, b, s_ in (("dialog", rows[0][0], "row 1 #1"), ("map-panel", rows[2][0], "row 3 #1")):
        o = B(b)
        f, mode = ui_piece(o, sx=48 / o.shape[1], sy=48 / o.shape[0], k=16, colours="own")
        f = nine(resize_mid(f, 48, 48))
        W(f, n, s_, f"9-slice 48x48 (corners 16x16), colours {mode}")
    # nameplate 48x16
    o = B(rows[0][1])
    f, mode = ui_piece(o, scale=16 / o.shape[0], k=14, colours="own")
    f = resize_mid(f, 48, 16)
    W(f, "nameplate", "row 1 #2", f"stretched in the middle to 48 px, colours {mode}")
    # next arrow 8x8
    o = B(rows[0][2])
    f, _ = ui_piece(o, size=(8, 8), k=8, colours="own", line=.5)
    W(centred(f, 8, 8), "next-arrow", "row 1 #3")
    # quest marks: 2 frames of "!" 8x16 (one scale), the "?" 8x16
    ex = [B(rows[0][3]), B(rows[0][4])]
    s = 16 / max(e.shape[0] for e in ex)
    fr = [ui_piece(e, scale=s, k=8, colours="own", line=.5)[0] for e in ex]
    W(np.concatenate([bottom(f, 8, 16) for f in fr], 1), "quest-mark", "row 1 #4-5", f"scale {s:.4f}", frames=2)
    o = B(rows[0][5])
    f, _ = ui_piece(o, size=(8, 16), k=8, colours="own", line=.5)
    W(bottom(f, 8, 16), "quest-turnin", "row 1 #6", "the '?' is wider than tall-thin '!': fitted to 8 px wide")
    # hearts: 2 frames 16x16 (full, empty), one scale
    hs = [B(rows[0][6]), B(rows[0][7])]
    s = 15 / max(max(h.shape[:2]) for h in hs)
    fr = [ui_piece(h, scale=s, k=10, colours="own", line=.4)[0] for h in hs]
    W(np.concatenate([centred(f, 16, 16) for f in fr], 1), "heart", "row 1 #7-8", f"full, empty; scale {s:.4f}", frames=2)

    # fishing minigame
    o = B(rows[1][0])
    f, mode = ui_piece(o, scale=24 / o.shape[1], k=14, colours="own")
    W(resize_mid(f, 24, 112), "fish-meter", "row 2 #1", f"24 px wide, middle rows repeated to 112, colours {mode}")
    o = B(rows[1][1])
    f, mode = ui_piece(o, scale=16 / o.shape[1], k=10, colours="own")
    W(resize_mid(f, 16, 24), "fish-zone", "row 2 #2", f"16 px wide, middle rows adjusted to 24, colours {mode}")
    o = B(rows[1][2])
    f, mode = ui_piece(o, scale=15 / o.shape[1], k=10, colours="own", line=.5)
    W(centred(f, 16, 16), "fish-icon", "row 2 #3")
    # progress frame and fill 8x112
    o = B(rows[1][3])
    f, mode = ui_piece(o, scale=8 / o.shape[1], k=10, colours="own")
    frame = resize_mid(f, 8, 112)
    W(frame, "progress-frame", "row 2 #4", "8 px wide, middle rows repeated to 112")
    W(progress_fill(frame, B(rows[1][4])), "progress-fill", "row 2 #5",
      "green fill covering the whole inner face of progress-frame (the game crops it), transparent elsewhere")

    # map markers: 9 frames 16x16, one scale
    mk = [B(b) for b in rows[2][1:10]]
    s = row_scale(mk)
    fr = [ui_piece(m, scale=s, k=12, colours="auto", line=.5)[0] for m in mk]
    W(np.concatenate([centred(f, 16, 16) for f in fr], 1), "map-markers", "row 3 #2-10",
      "farmhouse, cross, cave, mill, campfire, fish, npc face, question mark, player arrow; scale %.4f" % s, frames=9)
    # book 160x112
    o = B(rows[2][10])
    f, mode = ui_piece(o, sx=160 / o.shape[1], sy=112 / o.shape[0], k=16, colours="own")
    W(centred(f, 160, 112), "book", "row 3 #11", f"colours {mode}")
    o = B(rows[2][11])
    f, mode = ui_piece(o, size=(32, 32), k=12, colours="own", line=.4)
    W(centred(f, 32, 32), "map-piece-empty", "row 3 #12")
    preview(out[:8] + [out[-3]], "ui_a", scale=5, bg=(60, 90, 40))
    preview(out[8:-3] + out[-2:], "ui_b", scale=5, bg=(60, 90, 40))


def progress_fill(frame, full):
    """Green fill of the progress bar over the frame's whole inner face (the light parchment strip;
    the game crops it to the progress), transparent elsewhere. Colours: the source fill's column
    profile, averaged down to the face width."""
    face = (frame[..., 3] > 0) & (lum(frame[..., :3].astype(float)) > 170)
    ys, xs = np.nonzero(face)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    inner = np.zeros(face.shape, bool); inner[y0:y1, x0:x1] = True
    g = full.astype(int)
    green = (g[..., 1] > g[..., 0] + 25) & (g[..., 1] > g[..., 2] + 60) & (g[..., 3] > 200)
    gy, gx = np.nonzero(green)
    band = green[gy.min() + 10:gy.max() - 10]
    cnt = band.sum(0)
    cols = np.nonzero(cnt > .5 * cnt.max())[0]
    prof = np.array([full[gy.min() + 10:gy.max() - 10, c, :3][band[:, c]].mean(0) for c in cols])
    w = x1 - x0
    edges = np.linspace(0, len(cols), w + 1).round().astype(int)
    pc = np.array([prof[edges[i]:edges[i + 1]].mean(0) for i in range(w)])
    out = np.zeros_like(frame)
    out[y0:y1, x0:x1, :3] = np.clip(pc, 0, 255).astype(np.uint8)[None]
    out[y0, x0:x1, :3] = np.clip(pc * 1.15 + 10, 0, 255).astype(np.uint8)       # light top edge
    out[..., 3] = np.where(inner, 255, 0)
    return out


# ================================================================= main
if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    use_palette(no_purple=True)
    icons()
    fish()
    cooking()
    bees()
    ui()
    with open(MANIFEST, "w") as fh:
        json.dump(MAN, fh, indent=1); fh.write("\n")
    print(f"wrote {len(MAN)} files")
