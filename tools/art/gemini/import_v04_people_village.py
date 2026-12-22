"""v0.4 stages 3 and 4 assets: wolves and the spiriduș, hunting and the hermit, the abandoned village,
the strigoi, the pricolici and the iele, the Mayor Strigoi. They replace the PLACEHOLDERS made by
tools/art/make_v04_stage3_*.py and make_v04_stage4_*.py (which leave real art alone).

Run from this folder, one step at a time:
  python3 import_v04_people_village.py wolves|hunting|hermit|village|houses|night|mayor ...
Sources (source/, Gemini JPEG sheets on magenta, see "Prompturi Gemini – v0.4"):
  v04_24_wolves_spiridus.jpg         wolves  grey wolf (32x24), the pack leader (40x28), the spiriduș (16x24)
  v04_25_hunting_hermit.jpg          hunting the roe deer's hit/ko rows, hunting icons, hunter's hide, snare,
                                             feeding spot, hoof prints;  hermit  the hermit (32x32) + portrait
  v04_26_village.jpg                 village the mayor's house, the bell, the cemetery, the street things,
                                             the street ground textures (kept as files), lanterns, garlic, keys
  v04_26_fix_house_{porch,caved,blue_door}.jpg, v04_26_fix_church.jpg
                                     houses  the three houses and the church, front-facing redraws
  v04_27_strigoi_pricolici_iele.jpg  night   strigoi (24x32), pricolici (48x32), iele (24x32), the iele ring
  v04_28_mayor.jpg                   mayor   the Mayor Strigoi (48x64), the chain of office, the bell tower key
Writes public/assets (see docs/ASSETS.md); previews in preview/v04p_<step>.png, manifest in
manifests/v04_people_village.json.

Same pipeline as import_v04_combat / import_v04_story: soft magenta key (key2), demagenta on the edge,
one scale per character (checked against its neighbours in the game: wolves against the boar and the
fox, the hermit against the forester, the strigoi against the farmer, houses against the abandoned
house), block "mode" resample, one palette per character shared by all its frames (no flicker), the
selective dark outline, pink edge pixels to the outline. Translucent things drawn over magenta (smoke,
glow, the fading ghost) are rebuilt from how far each pixel is from the magenta, in grey or pale blue.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

import common
from common import ASSETS, HERE, OUTLINE, load, key, components, crop, board, save
import import_v03_items as items
from import_v03_items import fit, centred, trim, prep, write, own_colours, nearest, region
from import_characters import key2
import import_v04_combat as v4
import import_v04_story as v4s
from import_v04_story import unplaceholder, union

PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v04_people_village.json")
LUMW = np.array([.3, .59, .11])


# ================================================================= helpers
def show(objs, name, scale=4):
    items.preview(objs, name, scale=scale)
    os.replace(os.path.join(PREVIEW, f"v03_items_{name}.png"), os.path.join(PREVIEW, f"v04p_{name}.png"))


def cut(rgba, box, pad=4):
    return prep(crop(rgba, box, pad=pad))


def char_palette(objs, k=24, extra=4, far=28.):
    """One palette for all frames of a character (median cut of their solid pixels, then up to `extra`
    colours for small accents the first pass serves badly: a brass bell, red eyes), the magenta
    cast taken out of its entries, plus the outline colour."""
    px = np.concatenate([o[o[..., 3] > 200][:, :3] for o in objs])
    rng = np.random.default_rng(0)
    if len(px) > 400000:
        px = px[rng.choice(len(px), 400000, replace=False)]
    pal = own_colours(px, k)
    if extra:
        d = np.sqrt((((px[:, None, :].astype(float) - pal[None]) ** 2) * LUMW * 3).sum(-1)).min(1)
        rest = px[d > far]
        if len(rest) >= 30:
            pal = np.vstack([pal, own_colours(rest, extra)])
    mc = np.clip(np.minimum(pal[:, 0] - pal[:, 1], pal[:, 2] - pal[:, 1]), 0, None)
    mc = np.where((mc > 8) & (pal[:, 0] > .75 * pal[:, 2]), mc, 0)
    pal = pal.copy(); pal[:, 0] -= mc; pal[:, 2] -= mc
    return np.vstack([pal, OUTLINE[None].astype(float)])


def smooth(o, size):
    """Median filter on the colours (not the alpha): Gemini's fur and cloth texture is finer than a game
    pixel and turns into speckle when each block takes its most common colour."""
    if size < 3:
        return o
    size += 1 - size % 2
    rgb = Image.fromarray(np.ascontiguousarray(o[..., :3])).filter(ImageFilter.MedianFilter(size))
    out = o.copy(); out[..., :3] = np.asarray(rgb)
    return out


def red_eyes(o):
    """Glowing red eyes: saturated red, or the pink-white hot centre Gemini gives them (away from the
    edge, where pink would be magenta bleed)."""
    c = o[..., :3].astype(int)
    a = o[..., 3] > 128
    red = (c[..., 0] > 140) & (c[..., 0] > 2.2 * c[..., 1]) & (c[..., 0] > 2 * c[..., 2])
    hot = (c[..., 0] > 225) & (c[..., 1] > 110) & (c[..., 1] < 200) & (c[..., 0] - c[..., 1] > 50)
    inner = ndimage.binary_erosion(a, iterations=8)
    return a & (red | (hot & inner))


def stamp(f, src, mask_fn, colour, thr=.06):
    """Tiny accents the resample loses (red eyes: a few source pixels each): where enough of a game
    pixel's block holds them, the pixel takes the accent colour."""
    m = mask_fn(src).astype(np.uint8) * 255
    small = np.asarray(Image.fromarray(m).resize(f.shape[1::-1], Image.BOX)) / 255 > thr
    out = f.copy()
    small &= out[..., 3] > 0
    out[small, :3] = colour
    return out


def fit_all(objs, s, pal, line=.8, cut_=.45, med=None, accent=None):
    """Every object at scale s, coloured from the character palette (texture smoothed first);
    accent = (mask function, colour) stamps tiny details back (red eyes)."""
    med = int(round(.45 / s)) if med is None else med
    common._PAL = pal
    try:
        out = [fit(smooth(o, med), s, colours="palette", line=line, cut=cut_)[0] for o in objs]
        out = [firm(f, pal, line * .7) for f in out] if line else out
        if accent:
            out = [stamp(f, o, *accent) for f, o in zip(out, objs)]
        return out
    finally:
        common._PAL = None


def firm(f, pal, strength):
    """Darken the top and left edge pixels too (fit() only softens them), so the silhouette reads on the
    grass like the boar's and the fox's; the light still comes from the top left (bottom/right darker)."""
    a = f[..., 3] > 0
    p = np.pad(a, 1)
    top = a & (~p[:-2, 1:-1] | ~p[1:-1, :-2]) & p[2:, 1:-1] & p[1:-1, 2:]
    c = f[..., :3].astype(float)
    light = lum(f) > 70
    m = top & light
    c[m] = c[m] * (1 - strength) + OUTLINE * strength
    out = f.copy()
    out[m, :3] = nearest(c[m][None], pal)[0].astype(np.uint8)
    return out


def cell(f, W, H, dy=0, cx=None, name=""):
    """A frame on a WxH cell: feet on the bottom row (dy px higher), centred on cx (default: the
    middle of its solid pixels, so a swinging tail or a stretched leg does not shift the body)."""
    f = trim(f)
    a = f[..., 3] > 0
    if cx is None:
        cx = np.nonzero(a)[1].mean() + .5
    oh, ow = f.shape[:2]
    if oh + dy > H:
        print(f"  {name}: {oh + dy - H} px cut at the top")
        f = f[oh + dy - H:]; oh = f.shape[0]
    x0 = int(round(W / 2 - cx))
    x0 = max(0, min(x0, W - ow)) if ow <= W else (W - ow) // 2
    if ow > W:
        print(f"  {name}: {ow - W} px cut at the sides")
    out = np.zeros((H, W, 4), np.uint8)
    y0 = H - oh - dy
    sx0, sx1 = max(0, -x0), min(ow, W - x0)
    out[y0:y0 + oh, x0 + sx0:x0 + sx1] = f[:, sx0:sx1]
    return out


def sheet_img(rows_out, W, H, cols=4):
    """rows_out: [(name, [frame, ...])]; short rows repeat their frames to fill `cols`."""
    lines = []
    for name, fs in rows_out:
        fs = [fs[i * len(fs) // cols] for i in range(cols)] if len(fs) < cols else fs[:cols]
        lines.append(np.concatenate([f if f.shape[:2] == (H, W) else cell(f, W, H, name=name) for f in fs], 1))
    return np.concatenate(lines, 0)


def write_sheet(rows_out, W, H, rel, src, notes, fps=None, extra=None):
    img = sheet_img(rows_out, W, H)
    write(img, rel + ".png", "sheet", src, notes)
    meta = {"frame": [W, H]}
    if fps: meta["fps"] = fps
    meta["mirrorLeft"] = True
    meta["rows"] = [n for n, _ in rows_out]
    if extra: meta.update(extra)
    with open(os.path.join(ASSETS, rel + ".json"), "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")
    return img


def rows_preview(img, W, H, n=4):
    return [[img[r * H:(r + 1) * H, c * W:(c + 1) * W] for c in range(n)] for r in range(img.shape[0] // H)]


def lum(c):
    return c[..., :3].astype(float) @ LUMW


def match_colours(o, ref):
    """Recolour object o (RGBA) with ref's colours by lightness rank (histogram matching): the grey
    wolf's frames become the pack leader's dark coat."""
    a, b = o[..., 3] > 200, ref[..., 3] > 200
    lo, lr = lum(o), lum(ref)
    bins = 48
    qs = np.linspace(0, 100, bins + 1)
    edges_o = np.percentile(lo[a], qs)
    edges_r = np.percentile(lr[b], qs)
    rc = ref[b][:, :3].astype(float)
    lut = []
    for i in range(bins):
        m = (lr[b] >= edges_r[i]) & (lr[b] <= edges_r[i + 1])
        lut.append(rc[m].mean(0) if m.any() else lut[-1])
    lut = np.array(lut)
    idx = np.clip(np.searchsorted(edges_o, lo, side="right") - 1, 0, bins - 1)
    out = o.copy()
    out[..., :3] = np.where(a[..., None] | (o[..., 3:] > 0), lut[idx], o[..., :3]).astype(np.uint8)
    return out


def ghost(src_rgb, box, tones, cut_=.3, s=None, size=None, alpha_gain=1.0, min_g=0):
    """Something translucent drawn over the magenta (smoke, a glow, a fading ghost): its opacity is how far
    each pixel moved away from magenta (green rises, red and blue stay), its shade the pixel's lightness.
    Rebuilt in the given tones (dark to light), crisp pixels."""
    x0, y0, x1, y1 = box
    c = src_rgb[y0:y1, x0:x1].astype(float)
    g = c[..., 1]
    m = (np.minimum(c[..., 0], c[..., 2]) - g)
    a = np.clip((255 - np.clip(m, 0, 255)) / 255, 0, 1)
    a = np.clip((a - .28) / .5 * alpha_gain, 0, 1)
    a = np.where(g >= min_g, a, 0)
    L = np.clip(g / 255, 0, 1)
    obj = np.zeros(c.shape[:2] + (4,), np.uint8)
    T = np.array(tones, float)
    k = np.clip((L * len(T)).astype(int), 0, len(T) - 1)
    obj[..., :3] = T[k].astype(np.uint8)
    obj[..., 3] = (a * 255).astype(np.uint8)
    obj = trim(obj)
    oh, ow = obj.shape[:2]
    if s is None:
        s = min(size[0] / ow, size[1] / oh)
    nw, nh = max(1, round(ow * s)), max(1, round(oh * s))
    pre = np.concatenate([obj[..., :3] * (obj[..., 3:] / 255), obj[..., 3:]], -1).astype(np.uint8)
    small = np.asarray(Image.fromarray(pre, "RGBA").resize((nw, nh), Image.BOX)).astype(float)
    al = small[..., 3] / 255
    rgb = small[..., :3] / np.maximum(al[..., None], 1e-6)
    out = np.zeros((nh, nw, 4), np.uint8)
    out[..., :3] = nearest(np.clip(rgb, 0, 255), T).astype(np.uint8)
    out[..., 3] = np.where(al >= cut_, 255, 0)
    return trim(out)


GREY_SMOKE = [(112, 112, 118), (150, 150, 156), (190, 190, 194), (226, 226, 228)]
PALE_LIGHT = [(150, 170, 200), (186, 204, 228), (220, 232, 246), (248, 252, 255)]


def dissolve(f, keep=.5, seed=0):
    """Drop pixels in a checker-like random pattern: a figure fading away."""
    rng = np.random.default_rng(seed)
    out = f.copy()
    m = (out[..., 3] > 0) & (rng.random(out.shape[:2]) > keep)
    out[m] = 0
    return out


def over(base, top):
    out = base.copy()
    m = top[..., 3] > 0
    out[m] = top[m]
    return out


# ================================================================= sheet 24: wolves and the spiriduș
def wolves():
    src = "v04_24_wolves_spiridus.jpg"
    raw = load(src)
    rgba, rows = v4.sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    assert [len(r) for r in rows[:6]] == [4, 4, 4, 4, 6, 5], [len(r) for r in rows]
    # ---- the grey wolf: one scale from the trotting body (it fills 30 of the 32 px, like the boar)
    groups = {"idle": R(0), "trot": R(1), "run": R(2), "attack": R(3), "front": R(4)}
    objs = {n: [cut(rgba, b) for b in bs] for n, bs in groups.items()}
    allw = [o for os_ in objs.values() for o in os_]
    s = min(30 / max(o.shape[1] for o in objs["trot"]), 23.4 / max(o.shape[0] for o in allw))
    pal = char_palette(allw, 12)
    fr = {n: fit_all(os_, s, pal) for n, os_ in objs.items()}
    W, H = 32, 24
    # the leap is in the air: its feet stay above the row's ground line, as drawn
    base = max(b[3] for b in groups["attack"])
    air = [int(round((base - b[3]) * s)) for b in groups["attack"]]
    i, t, r, a, f = fr["idle"], fr["trot"], fr["run"], fr["attack"], fr["front"]
    leap = cell(a[1], W, H, dy=min(3, air[1]), name="leap")
    rows_out = [
        ("idle-down", [i[0]]), ("idle-up", [i[1]]), ("idle-right", [i[2]]), ("howl-right", [i[3]]),
        ("trot-right", t), ("run-right", r),
        ("crouch-right", [a[0], a[0], a[2], a[2]]), ("leap-right", [leap, leap, leap, a[2]]),
        ("hit", [f[4]]), ("dead", [f[5]]),
        ("run-down", f[:4]), ("trot-down", f[:4]),
    ]
    wolf = write_sheet(rows_out, W, H, "sprites/enemy/wolf", src, f"scale {s:.4f}, 32x24 frames", fps={"tool": 8})
    # ---- the pack leader: his own idle, howl, leap and beaten frames; the rest are the grey wolf's
    # frames at his scale in his dark coat
    lb = R(5)
    lobjs = [cut(rgba, b) for b in lb]
    sl = min(38 / max(o.shape[1] for o in lobjs), 28 / max(o.shape[0] for o in lobjs), 27.4 / max(o.shape[0] for o in allw))
    ref = lobjs[0]
    dark = {n: [match_colours(o, ref) for o in os_] for n, os_ in objs.items()}
    lpal = char_palette(lobjs + [o for os_ in dark.values() for o in os_], 12)
    L = fit_all(lobjs, sl, lpal)
    D = {n: fit_all(os_, sl, lpal) for n, os_ in dark.items()}
    W2, H2 = 40, 28
    lleap = cell(L[3], W2, H2, dy=2, name="leader leap")
    lrows = [
        ("idle-down", [D["idle"][0]]), ("idle-up", [D["idle"][1]]), ("idle-right", [L[0]]), ("howl-right", [L[1], L[1], L[2], L[2]]),
        ("trot-right", D["trot"]), ("run-right", D["run"]),
        ("crouch-right", [D["attack"][0], D["attack"][0], D["attack"][2], D["attack"][2]]), ("leap-right", [lleap, lleap, lleap, D["attack"][2]]),
        ("hit", [D["front"][4]]), ("dead", [L[4]]),
        ("run-down", D["front"][:4]), ("trot-down", D["front"][:4]),
    ]
    leader = write_sheet(lrows, W2, H2, "sprites/enemy/wolf-leader", src, f"scale {sl:.4f}, 40x28 frames; idle-down/up, trot, run, crouch, hit and run-down are the grey wolf's frames recoloured", fps={"tool": 8})
    # ---- the spiriduș: idle-down, idle-right, run x4, grab, laugh x2, vanish x2 (the smoke came pink)
    sp = rows[6]
    fig = sorted([b for b in sp if b[2] < 1405 and (b[3] - b[1]) > 150], key=lambda b: b[0])
    assert len(fig) == 9, len(fig)
    sobjs = [cut(rgba, b) for b in fig]
    ss = min(16 / max(o.shape[1] for o in sobjs), 23 / max(o.shape[0] for o in sobjs))
    spal = char_palette(sobjs, 22)
    S = fit_all(sobjs, ss, spal, line=.7, med=3)
    W3, H3 = 16, 24
    smoke1 = ghost(raw, (1405, 2050, 1585, 2300), GREY_SMOKE, s=ss, min_g=165)
    smoke2 = ghost(raw, (1585, 2050, 1725, 2300), GREY_SMOKE, s=ss)
    fade = over(cell(dissolve(S[0], .6, 3), W3, H3), cell(smoke1, W3, H3))
    shake = [np.roll(cell(S[1], W3, H3), d, 1) for d in (-1, 1)]
    srows = [
        ("idle-down", [S[0]]), ("idle-right", [S[1]]), ("sneak-right", S[2:6]), ("run-right", S[2:6]),
        ("grab-right", [S[6]]), ("laugh-right", [S[7], S[8]]), ("hit", shake), ("poof", [fade, smoke1, smoke2, smoke2]),
    ]
    spir = write_sheet(srows, W3, H3, "sprites/enemy/spiridus", src, f"scale {ss:.4f}, 16x24 frames; the vanishing smoke rebuilt grey (it came pink)", fps={"tool": 8})
    # ---- icons stay as they are (sheet 25 has the pelt and the fang)
    unplaceholder("sprites/enemy/wolf.png", "sprites/enemy/wolf-leader.png", "sprites/enemy/spiridus.png")
    boar = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "wild", "boar.png")).convert("RGBA"))
    fox = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "wild", "fox.png")).convert("RGBA"))
    show([[boar[72:96, 0:32], fox[96:120, 0:32]] + rows_preview(wolf, W, H)[4]]
         + rows_preview(wolf, W, H) + rows_preview(leader, W2, H2) + rows_preview(spir, W3, H3), "wolves", scale=4)
    print("wolves:", f"wolf {s:.4f}, leader {sl:.4f}, spiridus {ss:.4f}")


# ================================================================= sheet 25: hunting
def hunting():
    src = "v04_25_hunting_hermit.jpg"
    rgba, rows = v4.sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    # ---- the roe deer: its existing rows stay; hit and ko are replaced, alert and bound added
    meta = json.load(open(os.path.join(ASSETS, "sprites", "wild", "deer.json")))
    old = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "wild", "deer.png")).convert("RGBA"))
    W, H = meta["frame"]
    keep = [n for n in meta["rows"] if n not in ("hit", "ko", "hit-right", "ko-right", "alert-right", "bound-right")]
    base = [old[meta["rows"].index(n) * H:(meta["rows"].index(n) + 1) * H] for n in keep]
    dobjs = [cut(rgba, b) for b in R(0)]
    s = 24 / dobjs[0].shape[0]                      # the startled buck, antlers up: 24 px (the walking doe is 22)
    pal = np.vstack([np.unique(old[old[..., 3] > 0][:, :3], axis=0).astype(float), char_palette(dobjs, 10)])
    D = fit_all(dobjs, s, pal, line=.75)
    new = [("alert-right", [D[0]]), ("bound-right", [D[1], D[1], D[2], D[2]]), ("hit-right", [D[3]]), ("ko-right", [D[4]])]
    add = sheet_img(new, W, H)
    write(np.concatenate(base + [add], 0), "sprites/wild/deer.png", "sheet", src, f"rows alert/bound/hit/ko-right from sheet 25 at scale {s:.4f}; the others are the v0.3 deer")
    meta["rows"] = keep + [n for n, _ in new]
    with open(os.path.join(ASSETS, "sprites", "wild", "deer.json"), "w") as fh:
        fh.write(json.dumps(meta) + "\n")
    # ---- icons (one scale for the row)
    r1 = R(1)
    boxes = [r1[0], r1[1], r1[2], r1[3], r1[6], r1[8]]
    names = ["food.venison", "food.hare-meat", "product.deer-hide", "product.hare-pelt", "product.wolf-pelt", "dish.venison-stew"]
    ic, _ = items.icon_set(rgba, boxes, names, "items", src, notes={"dish.venison-stew": "the roast venison on its plate"})
    # thin things get their own scale (at the row's scale they would be a few pixels)
    ic += items.icon_set(rgba, [union(r1[4], r1[5])], ["product.antlers"], "items", src, fill=15)[0]
    ic += items.icon_set(rgba, [union(r1[7], (1270, 370, 1420, 530))], ["product.wolf-fang"], "items", src, fill=14)[0]
    names += ["product.antlers", "product.wolf-fang"]
    # ---- hunting things for later (no objects use them yet)
    r2 = R(2)
    later = [
        v4s.piece(rgba, r2[0], (32, 32), "sprites/hunting/hide.png", src, k=16),
        v4s.piece(rgba, r2[1], (16, 16), "sprites/hunting/snare.png", src),
        v4s.piece(rgba, r2[2], (32, 16), "sprites/hunting/feeding-spot.png", src, k=14),
        v4s.piece(rgba, r2[3], (16, 16), "sprites/hunting/tracks-deer.png", src, anchor="centre", line=0),
    ]
    unplaceholder(*[f"items/{n}.png" for n in names])
    walk = [old[meta["rows"].index("walk-right") * H:(meta["rows"].index("walk-right") + 1) * H, :W]]
    show([walk + [f for _, fs in new for f in fs[:1]] + [D[2]], ic, later], "hunting", scale=5)


# ================================================================= sheet 25: the hermit
def hermit():
    """As the v0.3 people (import_v03_characters): one scale from the standing figure, one palette for
    all frames, standing frames centred on the hood, walk frames overlaid on their standing frame;
    rows sit (by his fire, x2) and pray added after the forester's six rows."""
    import import_v03_characters as ch
    src = "v04_25_hunting_hermit.jpg"
    _, rows = v4.sheet(src)
    rgba = ch.clean_edges(key2(load(src)))
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    groups = [R(3), R(4), R(5), R(6), R(7)]
    assert [len(g) for g in groups] == [3, 4, 4, 4, 3], [len(g) for g in groups]
    frames = [[ch.Frame(ch.cut_box(rgba, b)) for b in g] for g in groups]
    for ri in (1, 2, 3):
        ref = frames[0][ri - 1]
        for f in frames[ri]:
            sh, _ = ch.align_x(ref, f)
            f.cx = ref.cx - sh
    for f in frames[4][:2]:                      # sitting by the fire: the log and the fire belong to the picture
        f.cx = f.src.shape[1] / 2
    target = 30                                  # the old man stoops a little (the forester is 31)
    scale = target / frames[0][0].height
    for _ in range(12):
        placed, report, ok = ch.render("hermit", frames, scale, "quant")
        if ok: break
        scale *= .985
    common._PAL = None
    placed = [[f[..., :4].copy() for f in r] for r in placed]
    idle = placed[0]
    sit = placed[4]
    rows_out = [("idle-down", [idle[0]]), ("idle-up", [idle[1]]), ("idle-right", [idle[2]]),
                ("walk-down", placed[1]), ("walk-up", placed[2]), ("walk-right", placed[3]),
                ("sit", [sit[0], sit[0], sit[1], sit[1]]), ("pray", [sit[2]])]
    img = write_sheet(rows_out, 32, 32, "sprites/npc/hermit", src, f"scale {scale:.4f} (standing figure {target} px); " + "; ".join(report))
    meta = json.load(open(os.path.join(ASSETS, "sprites", "npc", "hermit.json")))
    meta = {"frame": meta["frame"], "fps": {"walk": 8}, "mirrorLeft": True, "rows": meta["rows"]}
    with open(os.path.join(ASSETS, "sprites", "npc", "hermit.json"), "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")
    # the portrait: head and shoulders of the standing figure, on the portraits' cream
    f0 = frames[0][0]
    a = f0.src[..., 3] > 128
    top = f0.top
    side = int(f0.height * .42)
    x0 = int(round(f0.cx - side / 2))
    sq = np.zeros((side, side, 4), np.uint8)
    part = f0.src[top:top + side, max(0, x0):x0 + side]
    sq[:part.shape[0], max(0, -x0):max(0, -x0) + part.shape[1]] = part
    bg = Image.new("RGBA", (side, side), (233, 213, 180, 255))
    bg.alpha_composite(Image.fromarray(sq))
    pad = Image.new("RGBA", (int(side * 1.1), int(side * 1.1)), (233, 213, 180, 255))
    pad.alpha_composite(bg, ((pad.width - side) // 2, pad.height - side))
    im = pad.convert("RGB").filter(ImageFilter.UnsharpMask(radius=2, percent=70, threshold=2)).resize((48, 48), Image.LANCZOS)
    q = np.asarray(im.quantize(32, method=Image.MEDIANCUT, dither=Image.NONE).convert("RGB"))
    face = np.dstack([q, np.full((48, 48), 255, np.uint8)])
    strip = np.concatenate([face, face, face], 1)
    write(strip, "ui/portraits/hermit.png", "ui", src, "from his standing figure (head and shoulders), the same face for neutral, happy and worried")
    unplaceholder("sprites/npc/hermit.png", "ui/portraits/hermit.png")
    forester = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "npc", "forester.png")).convert("RGBA"))
    show([[forester[:32, :32], forester[64:96, :32]] + [r[0] for r in rows_preview(img, 32, 32)]] + rows_preview(img, 32, 32) + [[strip]], "hermit", scale=5)
    print("hermit:", f"scale {scale:.4f}", *report, sep="\n  ")


# ================================================================= sheet 26: the village
def recolour(f, mask, ramp):
    """Pixels in mask take the ramp colour (dark to light) of their lightness."""
    out = f.copy()
    L = lum(f)
    R = np.array(ramp, float)
    if mask.any():
        lo, hi = np.percentile(L[mask], 5), np.percentile(L[mask], 95)
        k = np.clip(((L - lo) / max(1, hi - lo) * len(R)).astype(int), 0, len(R) - 1)
        out[mask, :3] = R[k[mask]].astype(np.uint8)
    return out


def purple(f, d=12):
    """Purple and violet pixels (the magenta bled into glass and liquids)."""
    c = f[..., :3].astype(int)
    return (f[..., 3] > 0) & (c[..., 2] > c[..., 1] + d) & (c[..., 0] > c[..., 1] + 4)


DARK_GLASS = [(34, 38, 46), (52, 60, 70), (78, 90, 100), (120, 134, 140)]
WARM_GLASS = [(150, 70, 30), (214, 128, 44), (246, 192, 84), (255, 236, 160)]
CLEAR_WATER = [(40, 78, 120), (74, 130, 176), (128, 186, 220), (206, 236, 246)]


def halo(f, colour=(236, 196, 92), inner=None):
    """A one-pixel glow round an icon (the blessed lantern)."""
    a = f[..., 3] > 0
    ring = ndimage.binary_dilation(a, iterations=1) & ~a
    out = f.copy()
    out[ring, :3] = colour
    out[ring, 3] = 255
    # corners of the ring softer: only the side pixels stay
    diag = ring & ~ndimage.binary_dilation(a, structure=[[0, 1, 0], [1, 1, 1], [0, 1, 0]])
    out[diag] = 0
    return out


def fence_frames(seg):
    """16 connection frames (16x32, index N1 E2 S4 W8) from one fitted stretch of the cemetery fence:
    its middle 16 px is the panel, the picket nearest the middle is the post, a panel to the north is
    the picket tops seen one behind the other."""
    c = seg.shape[1] // 2
    P = seg[:, c - 8:c + 8]
    a = P[..., 3] > 0
    tops = [np.nonzero(a[:, x])[0].min() if a[:, x].any() else 99 for x in range(16)]
    # the post: the run of columns around the highest picket top nearest the middle
    best = min(range(4, 12), key=lambda x: (tops[x], abs(x - 7.5)))
    p0 = p1 = best
    while p0 > 0 and tops[p0 - 1] <= tops[best] + 1: p0 -= 1
    while p1 < 15 and tops[p1 + 1] <= tops[best] + 1: p1 += 1
    ph = P.shape[0]
    post = P[:, p0:p1 + 1]
    tip = post[tops[best]:tops[best] + 4]
    frames = []
    for mask in range(16):
        f = np.zeros((32, 16, 4), np.uint8)
        y0 = 32 - ph
        if mask & 1:                                     # the fence going north: picket tips one behind the other
            for y in range(-2, y0 + tops[best], 3):
                over_part = np.zeros_like(f)
                h = min(tip.shape[0] - max(0, -y), 32 - max(0, y))
                if h > 0:
                    over_part[max(0, y):max(0, y) + h, p0:p1 + 1] = tip[max(0, -y):max(0, -y) + h]
                    f = over(f, over_part)
        part = np.zeros_like(P)
        part[:, p0:p1 + 1] = post
        if mask & 8: part[:, :p0] = P[:, :p0]
        if mask & 2: part[:, p1 + 1:] = P[:, p1 + 1:]
        g = np.zeros_like(f); g[y0:] = part
        frames.append(over(f, g))
    return np.concatenate(frames, 1)


def village():
    src = "v04_26_village.jpg"
    rgba, rows = v4.sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    assert [len(r) for r in rows] == [4, 2, 6, 6, 3, 5], [len(r) for r in rows]
    P = v4s.piece
    out = []
    # ---- row 1: the mayor's house (houses 1-3 and the church came redrawn, see houses()); row 2: the bell
    mayor = P(rgba, R(0)[3], (96, 80), "sprites/village/house-mayor.png", src, k=24)
    bell = P(rgba, R(1)[1], (16, 16), "sprites/village/bell.png", src, anchor="centre")
    out.append([mayor, bell])
    # ---- row 3: the cemetery
    r2 = R(2)
    graves = [P(rgba, r2[0], (16, 32), "sprites/village/grave-cross-wood.png", src),
              P(rgba, r2[1], (16, 32), "sprites/village/grave-cross-stone.png", src),
              P(rgba, r2[2], (16, 16), "sprites/village/grave-mound.png", src),
              P(rgba, r2[3], (16, 16), "sprites/village/grave-open.png", src)]
    fobj, gobj = cut(rgba, r2[4]), cut(rgba, r2[5])
    sf = 32 / gobj.shape[1]                              # the gate fills its 32 px; the fence at its scale
    fpal = char_palette([fobj, gobj], 14)
    seg, gate = fit_all([fobj, gobj], sf, fpal, line=.7)
    fence = fence_frames(seg)
    write(fence, "sprites/village/cemetery-fence.png", "sprite", f"{src} row 3 #4", f"scale {sf:.4f}; 16 connection frames (N1 E2 S4 W8)", frames=16)
    write(cell(gate, 32, 32), "sprites/village/cemetery-gate.png", "sprite", f"{src} row 3 #5", f"scale {sf:.4f}")
    out.append(graves + [fence[:, 16 * 10:16 * 11]] * 3 + [cell(gate, 32, 32)] + [fence[:, 16 * 10:16 * 11]] * 2)
    out.append([fence[:, 16 * m:16 * (m + 1)] for m in range(16)])
    # ---- row 4: the street
    r3 = R(3)
    wobj = cut(rgba, r3[0])
    a = wobj[..., 3] > 128
    band = a[int(a.shape[0] * .8):]
    xs = np.nonzero(band.any(0))[0]
    runs = np.split(xs, np.nonzero(np.diff(xs) > 2)[0] + 1)
    ring = max(runs, key=len)                            # the stone ring is the widest thing at the bottom
    ring_cx = (ring[0] + ring[-1] + 1) / 2
    sw = 22 / len(ring)                                  # the stone ring 22 px across (1.4 tiles)
    wf, _ = fit(wobj, sw, colours="own", k=18, line=.7)
    well = items.bottom(wf, 64, 64, cx=ring_cx * wf.shape[1] / wobj.shape[1])
    write(well, "sprites/village/well-sweep.png", "sprite", f"{src} row 4 #0", f"scale {sw:.4f}, the stone ring on the middle (64x64)")
    lobj = cut(rgba, r3[1])
    sl = min(16 / lobj.shape[1], 48 / lobj.shape[0])
    lf, _ = fit(lobj, sl, colours="own", k=14, line=.6)
    # the glass came purple from the magenta: found on the source (violet, lighter than the iron frame),
    # carried down to the game pixels, made dark (unlit) or warm (lit)
    c = lobj[..., :3].astype(int)
    gsrc = (lobj[..., 3] > 128) & (c[..., 2] > c[..., 1] + 18) & (c[..., 0] > c[..., 1] + 8) & (c.sum(-1) > 200)
    gsrc = ndimage.binary_closing(gsrc, iterations=3)
    gm = np.asarray(Image.fromarray(gsrc.astype(np.uint8) * 255).resize(lf.shape[1::-1], Image.BOX)) > 90
    gm &= lf[..., 3] > 0
    head = np.zeros_like(gm)                             # the hanging lantern: upper right of the sprite
    head[:int(lf.shape[0] * .45), int(lf.shape[1] * .45):] = True
    gm = (gm | (lum(lf) > 110)) & head & (lf[..., 3] > 0)
    lamp = items.bottom(recolour(lf, gm, DARK_GLASS), 16, 48)
    write(lamp, "sprites/village/street-lamp.png", "sprite", f"{src} row 4 #1", f"scale {sl:.4f}; purple glass made dark ({int(gm.sum())} px)")
    lit_lamp = items.bottom(recolour(lf, gm, WARM_GLASS), 16, 48)
    glass48 = items.bottom(np.dstack([lf[..., :3], (gm * 255).astype(np.uint8)]), 16, 48)[..., 3] > 0
    bench = P(rgba, r3[2], (32, 32), "sprites/village/bench-gate.png", src)
    table = P(rgba, r3[3], (32, 24), "sprites/village/table-laid.png", src)
    cart = P(rgba, r3[4], (48, 40), "sprites/village/hay-cart.png", src, k=18)
    dog = P(rgba, r3[5], (24, 24), "sprites/village/dog-house.png", src)
    # the belfry lamps: the street lamp's lantern on a short post (its post cut in the middle)
    keep_top, keep_bottom = 20, 10
    short = np.concatenate([lamp[:keep_top], lamp[48 - keep_bottom:]], 0)
    short = np.concatenate([np.zeros((32 - short.shape[0], 16, 4), np.uint8), short], 0)
    shorten = lambda x: np.concatenate([np.zeros((32 - keep_top - keep_bottom,) + x.shape[1:], x.dtype), x[:keep_top], x[48 - keep_bottom:]], 0)
    lit = shorten(lit_lamp)
    warm = shorten(glass48)
    lightm = np.zeros_like(lit)
    lightm[warm] = lit[warm]
    write(short, "sprites/places/belfry-lamp.png", "sprite", f"{src} row 4 #1", "the street lamp with a shorter post")
    write(lit, "sprites/places/belfry-lamp-lit.png", "sprite", f"{src} row 4 #1", "lit: warm glass")
    write(lightm, "sprites/places/belfry-lamp-lit.light.png", "light", f"{src} row 4 #1", "the lit glass only")
    out.append([well, lamp, short, lit, bench, table, cart, dog])
    # ---- row 6: icons. Lanterns: lit = tool.lantern (and blessed: a golden glow), unlit kept for later
    r5 = R(5)
    names = ["tool.lantern", "tool.lantern-unlit", "item.garlic-braid", "item.holy-water", "item.church-key"]
    ic, _ = items.icon_set(rgba, r5, names, "items", src)
    unlit = recolour(ic[1], purple(ic[1]), DARK_GLASS)
    write(unlit, "items/tool.lantern-unlit.png", "icon", f"{src} row 6 #1", "not used yet; purple glass made dark")
    lit_ic = ic[0]
    if purple(lit_ic).any():
        lit_ic = recolour(lit_ic, purple(lit_ic), WARM_GLASS)
        write(lit_ic, "items/tool.lantern.png", "icon", f"{src} row 6 #0", "purple glass made warm")
    small = trim(lit_ic)
    blessed = halo(centred(small, 16, 16)) if small.shape[0] <= 14 and small.shape[1] <= 14 else halo(lit_ic)
    write(blessed, "items/gear.lantern-blessed.png", "icon", f"{src} row 6 #0", "the lit lantern with a golden glow")
    water = recolour(ic[3], purple(ic[3]), CLEAR_WATER)
    write(water, "items/item.holy-water.png", "icon", f"{src} row 6 #3", "no item yet; purple made clear blue")
    out.append([lit_ic, unlit, blessed, ic[2], water, ic[4]])
    unplaceholder(*[f"sprites/village/{n}.png" for n in ("house-mayor", "grave-cross-wood", "grave-cross-stone", "grave-mound", "grave-open",
                                                         "cemetery-fence", "cemetery-gate", "well-sweep", "street-lamp", "table-laid", "hay-cart", "dog-house")],
                  "sprites/places/belfry-lamp.png", "sprites/places/belfry-lamp-lit.png", "sprites/places/belfry-lamp-lit.light.png",
                  "items/tool.lantern.png", "items/gear.lantern-blessed.png", "items/item.garlic-braid.png")
    # the street textures: kept as a preview for a later ground set (no free autotile room in the tileset)
    raw = load(src)
    tex = [np.dstack([v4s.texture(raw, b).astype(np.uint8), np.full((16, 16), 255, np.uint8)]) for b in R(4)]
    out.append(tex)
    show(out, "village", scale=4)


# ================================================================= sheet 26 redraws: three houses and the church
def building(name, W, H, rel, margin=2, dirt=3):
    """A front-facing redraw over a layout guide: the building stands on a dark ground line that runs
    across the whole image, with a strip of dirt under it. The line and the dirt outside the building
    go; a low mound of the dirt stays under the building (as under the abandoned house), so it sits on
    any ground. Anything else standing apart (the fallen fence by the blue-door house) is left out."""
    raw = load(name)
    rgba = prep(key2(raw))
    a = rgba[..., 3] > 128
    h, w = a.shape
    full = np.nonzero(a.sum(1) > .97 * w)[0]              # the ground line
    line0, line1 = full.min(), full.max()
    body = rgba[:line0].copy()
    lab, n = ndimage.label(body[..., 3] > 128, structure=np.ones((3, 3)))
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    keep = lab == (int(np.argmax(sizes)) + 1)
    keep = ndimage.binary_dilation(keep, iterations=3)
    body[~keep] = 0
    ys, _ = np.nonzero(body[..., 3] > 128)
    # its width: the roof's (anything lying further out, like the fallen fence, is left out)
    upper = body[ys.min():ys.min() + int((line0 - ys.min()) * .6), :, 3] > 128
    xs = np.nonzero(upper.any(0))[0]
    body[:, :xs.min()] = 0; body[:, xs.max() + 1:] = 0
    # the walls' width just above the ground (the roof's eaves reach further)
    base = body[line0 - 60:line0 - 20, :, 3] > 128
    bx = np.nonzero(base.mean(0) > .5)[0]
    x0, x1 = bx.min(), bx.max()
    s = min((W - margin) / (xs.max() - xs.min() + 1), (H - dirt) / (line0 - ys.min() + 6))
    # the dirt: a few game pixels of the strip below the line, under the walls only, rounded at the ends
    dh = int(round(dirt / s))
    strip = rgba[line1 + 2:line1 + 2 + dh, :].copy()
    yy, xx = np.mgrid[0:strip.shape[0], 0:w]
    cx, rx = (x0 + x1) / 2, (x1 - x0) / 2 + 8 / s
    inside = ((xx - cx) / rx) ** 2 + (yy / max(1, dh)) ** 2 <= 1
    strip[..., 3] = np.where(inside & (strip[..., 3] > 128), 255, 0)
    whole = np.concatenate([body[ys.min():], strip], 0)
    whole = whole[:, xs.min():xs.max() + 1]
    pal = char_palette([whole], 28)
    f = fit_all([whole], s, pal, line=.6, med=int(round(.2 / s)))[0]
    img = cell(f, W, H, cx=f.shape[1] / 2, name=rel)
    write(img, rel, "sprite", name, f"scale {s:.4f}; ground line cut, {dirt} px of the dirt kept under the walls")
    return img


def houses():
    out = [building("v04_26_fix_house_porch.jpg", 64, 64, "sprites/village/house-porch.png"),
           building("v04_26_fix_house_caved.jpg", 64, 64, "sprites/village/house-caved.png"),
           building("v04_26_fix_house_blue_door.jpg", 48, 64, "sprites/village/house-blue-door.png"),
           building("v04_26_fix_church.jpg", 96, 128, "sprites/village/church.png")]
    unplaceholder(*[f"sprites/village/{n}.png" for n in ("house-porch", "house-caved", "house-blue-door", "church")])
    old = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "places", "house-abandoned.png")).convert("RGBA"))
    mayor = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "village", "house-mayor.png")).convert("RGBA"))
    show([[old] + out + [mayor]], "houses", scale=3)


# ================================================================= sheet 27: strigoi, pricolici, iele
def bayer_fade(alpha, seed=0):
    """Soft alpha (0..1) to crisp pixels with an ordered dither, so a fade stays pixel art."""
    B = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16 + 1 / 32
    h, w = alpha.shape
    th = np.tile(B, (h // 4 + 1, w // 4 + 1))[:h, :w]
    return alpha > th


def ring_cut(raw, box, W, H, name, src):
    """The iele ring came on a green rectangle of grass: an oval mask keeps the mushrooms and the grass
    inside, the grass outside fades out (dithered) so the ring sits on any ground."""
    x0, y0, x1, y1 = box
    sub = raw[y0 + 4:y1 - 4, x0 + 4:x1 - 4]
    h, w = sub.shape[:2]
    s = min(W / w, H / h)
    nw, nh = int(round(w * s)), int(round(h * s))
    im = Image.fromarray(np.clip(sub, 0, 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(radius=1.5, percent=60, threshold=2))
    small = np.asarray(im.resize((nw, nh), Image.BOX)).astype(float)
    yy, xx = np.mgrid[0:nh, 0:nw]
    r = np.sqrt(((xx + .5 - nw / 2) / (nw / 2)) ** 2 + ((yy + .5 - nh / 2) / (nh / 2)) ** 2)
    alpha = np.clip((1.0 - r) / .2, 0, 1)
    # mushrooms (light caps) near the edge always stay
    L = small @ LUMW
    caps = (L > 175) & (r < .98)
    a = bayer_fade(alpha) | caps
    pal = own_colours(small[a].astype(np.uint8), 20)
    q = nearest(small, pal).astype(np.uint8)
    out = np.zeros((nh, nw, 4), np.uint8)
    out[..., :3] = q
    out[..., 3] = np.where(a, 255, 0)
    img = centred(out, W, H)
    write(img, name, "sprite", f"{src} ({x0},{y0})", f"scale {s:.4f}; oval cut out of the green rectangle, the outer grass dithered away")
    return img


def split_box(rgba, box):
    """Two figures that touch: split at the thinnest column in the middle third."""
    x0, y0, x1, y1 = box
    col = (rgba[y0:y1, x0:x1, 3] > 128).sum(0)
    lo, hi = (x1 - x0) // 3, 2 * (x1 - x0) // 3
    cx = x0 + lo + int(np.argmin(col[lo:hi]))
    return (x0, y0, cx, y1), (cx, y0, x1, y1)


def night():
    src = "v04_27_strigoi_pricolici_iele.jpg"
    raw = load(src)
    rgba, rows = v4.sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    assert [len(r) for r in rows[:4]] == [4, 4, 4, 4], [len(r) for r in rows]
    # ---- the strigoi (24x32): as tall as the farmer, a little hunched
    sb = {"idle": R(0), "glide": R(1), "down": R(2), "attack": R(3), "recoil": R(4)[:3]}
    so = {n: [cut(rgba, b) for b in bs] for n, bs in sb.items()}
    allo = [o for v in so.values() for o in v]
    s = min(29.5 / max(o.shape[0] for o in so["idle"]), 23.5 / max(o.shape[1] for o in allo))
    dust_boxes = [(596, 925, 745, 1152), (775, 900, 940, 1152), (985, 1030, 1135, 1152)]
    dust = [ghost(raw, b, GREY_SMOKE, s=s, min_g=60) for b in dust_boxes]
    pal = char_palette(allo, 20)
    F = {n: fit_all(v, s, pal, line=.75, med=3, accent=(red_eyes, (196, 36, 32))) for n, v in so.items()}
    i, a, r = F["idle"], F["attack"], F["recoil"]
    srows = [("idle-down", [i[0], i[0], i[1], i[1]]), ("idle-up", [i[2]]), ("idle-right", [i[3]]),
             ("glide-right", F["glide"]), ("glide-down", F["down"]),
             ("attack-right", [a[1], a[2], a[2], a[1]]), ("recoil", [r[0], r[0], r[1], r[1]]), ("hit", [r[2]]),
             ("dust", [dust[0], dust[1], dust[2], dust[2]]), ("attack-down", [a[0]])]
    strig = write_sheet(srows, 24, 32, "sprites/enemy/strigoi", src, f"scale {s:.4f}, 24x32 frames; dust rebuilt grey from the sheet's particles")
    # ---- the pricolici (48x32): a black wolf bigger than the grey ones; the man kneels at the same scale
    r6 = R(6)
    merged = max(r6, key=lambda b: b[2] - b[0])
    a_, b_ = split_box(rgba, merged)
    r6 = sorted([b for b in r6 if b != merged] + [a_, b_], key=lambda b: b[0])
    assert len(r6) == 8, len(r6)
    po = [cut(rgba, b) for b in r6]
    co = [cut(rgba, b) for b in R(7)]
    sp = min(.155, 46 / max(o.shape[1] for o in po + co), 31 / max(o.shape[0] for o in po + co))
    ppal = char_palette(po + co, 20)
    Pf = fit_all(po, sp, ppal, line=.75)
    Cf = fit_all(co, sp, ppal, line=.75)
    prow = [("idle-right", [Pf[0]]), ("prowl-right", [Pf[1], Pf[2], Pf[3], Pf[2]]), ("lunge-right", [Pf[4], Pf[5], Pf[5], Pf[5]]),
            ("hit", [Pf[6]]), ("dead", [Pf[7]]), ("change", Cf)]
    pric = write_sheet(prow, 48, 32, "sprites/enemy/pricolici", src, f"scale {sp:.4f}, 48x32 frames; Gemini drew 8 frames on the wolf row: idle, prowl x3, lunge x2, hit, lying")
    # ---- the iele (24x32, for stage 6): dance x4, beckon x2, vanish x2 (the glow came pink: pale light)
    io = [cut(rgba, b) for b in R(8)] + [cut(rgba, b) for b in R(9)[:2]]
    si = min(s, 23.5 / max(o.shape[1] for o in io), 31 / max(o.shape[0] for o in io))
    ipal = char_palette(io, 18)
    I = fit_all(io, si, ipal, line=.7, med=3)
    v1 = ghost(raw, (405, 1852, 562, 2078), PALE_LIGHT, s=si, min_g=110)
    v2 = ghost(raw, (590, 1852, 740, 2078), PALE_LIGHT, s=si, min_g=110)
    irows = [("dance", I[:4]), ("beckon", [I[4], I[4], I[5], I[5]]), ("vanish", [over(cell(dissolve(I[5], .7, 5), 24, 32), cell(v1, 24, 32)), v1, v2, v2])]
    iele = write_sheet(irows, 24, 32, "sprites/enemy/iele", src, f"scale {si:.4f}, 24x32 frames; the vanishing glow rebuilt pale white-blue (it came pink)")
    # ---- the iele ring (64x48), plain and glowing
    rings = R(10)
    ring = ring_cut(raw, rings[0], 64, 48, "sprites/places/iele-ring.png", src)
    glow = ring_cut(raw, rings[1], 64, 48, "sprites/places/iele-ring-glow.png", src)
    unplaceholder("sprites/enemy/strigoi.png", "sprites/enemy/pricolici.png")
    farmer = items.FARMER
    fairy = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "places", "fairy-ring.png")).convert("RGBA"))
    show([[farmer] + [rr[0] for rr in rows_preview(strig, 24, 32)]] + rows_preview(strig, 24, 32) + rows_preview(pric, 48, 32)
         + rows_preview(iele, 24, 32) + [[ring, glow, fairy]], "night", scale=4)
    print("night:", f"strigoi {s:.4f}, pricolici {sp:.4f}, iele {si:.4f}")


# ================================================================= sheet 28: the Mayor Strigoi
FLAG = {"blue": (36, 66, 150), "yellow": (236, 196, 46), "red": (190, 34, 40)}


def tricolour_src(o, head=.24):
    """His sash came out rainbow-coloured: on the source, below the head, its reds and oranges become
    the flag's red, yellows and greens its yellow, blues and violets its blue (the gold chain is less
    saturated than the sash and stays)."""
    c = o[..., :3].astype(float) / 255
    mx, mn = c.max(-1), c.min(-1)
    s = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    d = np.maximum(mx - mn, 1e-6)
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    a = o[..., 3] > 128
    ys = np.nonzero(a.any(1))[0]
    body = np.zeros_like(a)
    body[ys.min() + int((ys.max() - ys.min()) * head):] = True
    m = a & body & (mx > .35)
    red = m & (s > .62) & ((h < 16) | (h > 330))
    yel = m & (s > .5) & (mx > .55) & (h >= 16) & (h < 75)
    blu = m & (s > .3) & (h >= 75) & (h < 300)
    out = o.copy()
    shade = np.clip(mx / np.percentile(mx[m], 80) if m.any() else mx, .55, 1.1)[..., None]
    for mask, col in ((red, "red"), (yel, "yellow"), (blu, "blue")):
        out[mask, :3] = np.clip(np.array(FLAG[col]) * shade[mask], 0, 255).astype(np.uint8)
    return out


def tricolour_px(f):
    """At game size the sash is two pixels wide: a third band of blue goes under its yellow, so it
    reads blue-yellow-red."""
    c = f[..., :3].astype(int)
    a = f[..., 3] > 0
    def near(col, tol=40):
        return a & (np.abs(c - np.array(FLAG[col])).sum(-1) < tol * 3)
    yel, blu, red = near("yellow"), near("blue"), near("red")
    out = f.copy()
    below = np.zeros_like(yel); below[1:] = yel[:-1]
    coat = a & ((c @ LUMW) < 110) & ~red & ~blu & ~yel
    cand = below & coat
    # only under a yellow that has red above it (the sash, not the chain)
    above_red = np.zeros_like(red); above_red[1:] = red[:-1]
    sash_yel = yel & (above_red | np.roll(above_red, 1, 1) | np.roll(above_red, -1, 1))
    ok = np.zeros_like(yel); ok[1:] = sash_yel[:-1]
    out[cand & ok, :3] = FLAG["blue"]
    return out


def mayor():
    src = "v04_28_mayor.jpg"
    raw = load(src)
    rgba, rows = v4.sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    assert [len(r) for r in rows] == [4, 4, 4, 4, 4, 4, 1, 4, 2, 3, 2], [len(r) for r in rows]
    call = R(7)
    groups = {"idle": R(0), "glide": R(1), "down": R(2), "lunge": R(3), "lunged": R(4), "mist": R(5),
              "call": [call[0], union(call[1], call[2], call[3], rows[6][0])], "tired": R(8), "end": R(9)[:2]}
    objs = {n: [tricolour_src(cut(rgba, b)) for b in bs] for n, bs in groups.items()}
    allo = [o for v in objs.values() for o in v]
    W, H = 48, 64
    s = min(47 / max(o.shape[1] for o in allo), 63 / max(o.shape[0] for o in allo))
    pal = np.vstack([char_palette(allo, 24, extra=6), np.array(list(FLAG.values()), float)])
    F = {n: [tricolour_px(f) for f in fit_all(v, s, pal, line=.75, med=3, accent=(red_eyes, (200, 36, 32)))] for n, v in objs.items()}
    fade = ghost(raw, (1005, 1945, 1135, 2190), PALE_LIGHT, s=s, min_g=90)
    i, e = F["idle"], F["end"]
    mrows = [("idle-down", [i[0], i[0], i[1], i[1]]), ("idle-up", [i[2]]), ("idle-right", [i[3]]),
             ("glide-right", F["glide"]), ("glide-down", F["down"]), ("lunge-right", F["lunge"]), ("lunge-down", F["lunged"]),
             ("mist", F["mist"]), ("call", [F["call"][0], F["call"][0], F["call"][1], F["call"][1]]),
             ("tired", [F["tired"][0], F["tired"][0], F["tired"][1], F["tired"][1]]), ("hit", [e[0]]), ("calm", [e[1]]),
             ("fade", [over(cell(dissolve(e[1], .6, 7), W, H), cell(fade, W, H)), fade, cell(dissolve(fade, .5, 8), W, H), np.zeros((H, W, 4), np.uint8)])]
    img = write_sheet(mrows, W, H, "sprites/enemy/strigoi-mayor", src, f"scale {s:.4f}, 48x64 frames; sash recoloured to the tricolour; the fading ghost rebuilt pale (it came pink)")
    ic = items.icon_set(rgba, R(10), ["item.mayor-chain", "item.belltower-key"], "items", src)[0]
    unplaceholder("sprites/enemy/strigoi-mayor.png", "items/item.belltower-key.png")
    show([[items.FARMER] + [r[0] for r in rows_preview(img, W, H)]] + rows_preview(img, W, H) + [ic], "mayor", scale=3)
    print("mayor:", f"scale {s:.4f}")


STEPS = {"wolves": wolves, "hunting": hunting, "hermit": hermit, "village": village, "houses": houses, "night": night, "mayor": mayor}

if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    for step in (sys.argv[1:] or []):
        STEPS[step]()
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else []
    names = {m["file"] for m in items.MAN}
    with open(MANIFEST, "w") as fh:
        json.dump([m for m in old if m["file"] not in names] + items.MAN, fh, indent=1); fh.write("\n")
