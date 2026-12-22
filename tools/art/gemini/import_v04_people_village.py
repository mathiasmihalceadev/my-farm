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


def char_palette(objs, k=24):
    """One palette for all frames of a character (median cut of their solid pixels), the magenta
    cast taken out of its entries, plus the outline colour."""
    px = np.concatenate([o[o[..., 3] > 200][:, :3] for o in objs])
    rng = np.random.default_rng(0)
    if len(px) > 400000:
        px = px[rng.choice(len(px), 400000, replace=False)]
    pal = own_colours(px, k)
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


def fit_all(objs, s, pal, line=.8, cut_=.45, med=None):
    """Every object at scale s, coloured from the character palette (texture smoothed first)."""
    med = int(round(.45 / s)) if med is None else med
    common._PAL = pal
    try:
        out = [fit(smooth(o, med), s, colours="palette", line=line, cut=cut_)[0] for o in objs]
        return [firm(f, pal, line * .7) for f in out] if line else out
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


STEPS = {"wolves": wolves, "hunting": hunting, "hermit": hermit}

if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    for step in (sys.argv[1:] or []):
        STEPS[step]()
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else []
    names = {m["file"] for m in items.MAN}
    with open(MANIFEST, "w") as fh:
        json.dump([m for m in old if m["file"] not in names] + items.MAN, fh, indent=1); fh.write("\n")
