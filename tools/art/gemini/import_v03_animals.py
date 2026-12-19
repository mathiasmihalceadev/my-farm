"""Import the v0.3 wild animals from the Gemini sheets.

Run from this folder:  python3 import_v03_animals.py
Sources: source/v03_04a_deer_fox.jpg, v03_04b_small_animals.jpg, v03_04c_hare_boar_frog_eagle.jpg,
         v03_08_bees.jpg (only the flying bee and the small swarms).
Writes public/assets/sprites/wild/<id>.png + <id>.json (character sheets like sprites/animals:
4 columns, one row per animation, rows with fewer frames repeat them, "mirrorLeft": true),
previews in preview/v03_animals_<sheet>.png and manifests/v03_animals.json.

Pipeline (same as import_characters.animals): soft magenta key (key2) + demagenta on the edges,
ONE scale per animal for all its frames, palette snap without the purples and the selective
outline. Frames are placed with the body centre (centroid after eroding legs, tails and wings
away) on the canvas centre and the lowest pixel on the bottom row. Butterflies, firefly and bees
keep their whites/yellows: they are quantized per sprite instead of snapped to the palette.
"""
import json, os
import numpy as np
from PIL import Image
from scipy import ndimage

import common
from common import load, key, components, crop, fit, add_outline, board, snap, ASSETS, HERE, OUTLINE
from import_characters import key2, use_palette, colours, trim, C, fit_mode
from import_nature import demagenta, fit_px

OUT = os.path.join(ASSETS, "sprites", "wild")
PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v03_animals.json")
NAME_RE = r"^[a-z]+(-(down|up)?(right|left)|-down|-up)?$"
manifest = []
notes = []                      # deviations, printed at the end


# ---------------------------------------------------------------- source helpers
class Sheet:
    def __init__(self, name):
        self.name = name
        src = load(name)
        self.rows = components(key(src))
        self.rgba = demagenta(key2(src), dist=3)

    def obj(self, r, c, grow=(0, 0, 0, 0)):
        """Keyed crop of object (row, column); grow=(left, top, right, bottom) widens the box to
        pick up loose bits that belong to it (hit sparks, dust)."""
        x0, y0, x1, y1 = self.rows[r][c]
        box = (x0 - grow[0], y0 - grow[1], x1 + grow[2], y1 + grow[3])
        return crop(self.rgba, box, pad=3), f"{self.name} #{r}.{c}"


def body_x(obj, frac=.12):
    """Body column at source resolution: centroid of the alpha after an erosion that removes
    legs, tails, ears and thin wings (falls back to the plain centroid)."""
    a = obj[..., 3] > 128
    k = max(1, int(round(frac * min(obj.shape[:2]))))
    e = ndimage.binary_erosion(a, iterations=k)
    if e.sum() < 0.08 * a.sum():
        e = ndimage.binary_erosion(a, iterations=max(1, k // 2))
    if e.sum() == 0:
        e = a
    return float(np.nonzero(e)[1].mean())


def fit_frame(obj, scale, sparks=False):
    """Resample and return (sprite, anchor column in sprite pixels). Per game pixel the most common
    palette colour of its block (import_characters.fit_mode): much crisper eyes, faces and tusks
    than averaging at these small sizes. sparks=True: loose bright bits (hit sparks) are split off
    and drawn with a low coverage threshold so they survive the downscale."""
    spark = None
    if sparks:
        a = obj[..., 3] > 128
        lab, n = ndimage.label(ndimage.binary_dilation(a, iterations=2))
        sizes = ndimage.sum(a, lab, range(1, n + 1))
        body = lab == (np.argmax(sizes) + 1)
        lum = obj[..., :3].astype(float) @ np.array([.3, .59, .11])
        loose = a & ~body
        spark = loose & (lum > 150)
        obj = obj.copy(); obj[loose, 3] = 0
    ax = body_x(obj) * scale
    f = fit_mode(obj, scale)
    if spark is not None and spark.any():
        oh, ow = obj.shape[:2]
        nh, nw = f.shape[:2]
        ys, xs = np.nonzero(spark)
        hit = np.zeros((nh, nw), int)
        np.add.at(hit, (np.minimum((ys * nh / oh).astype(int), nh - 1),
                        np.minimum((xs * nw / ow).astype(int), nw - 1)), 1)
        blk = (oh / nh) * (ow / nw)
        m = (hit >= .12 * blk) & (f[..., 3] == 0)
        f[m] = C((250, 242, 225))
    ys, xs = np.nonzero(f[..., 3])
    f = f[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    return f, int(round(ax - xs.min()))


def row_anchor(fits, W):
    """Canvas column for the body of every frame of one row: the centre, moved as little as
    needed (the same for the whole row, so nothing jitters) to keep every frame inside."""
    L = max(ax for _, ax in fits)
    R = max(f.shape[1] - ax for f, ax in fits)
    if L + R <= W:
        return min(max(W // 2, L), W - R)
    return W - R          # cannot fit: keep the front (head, right side) inside, clip behind


def place(f, ax, W, H, label, at=None):
    """Anchor column on canvas column `at` (default: centre), lowest pixel on the bottom row.
    at=None and a frame that would stick out: clamp it inside and report it."""
    out = np.zeros((H, W, 4), np.uint8)
    oh, ow = f.shape[:2]
    if at is None:
        at = min(max(W // 2, ax), W - (ow - ax)) if ow <= W else W // 2
        if at != W // 2:
            notes.append(f"{label}: moved {at - W // 2:+d} px to fit (row could not stay aligned)")
    x0, y0 = at - ax, H - oh
    if x0 < 0 or y0 < 0 or x0 + ow > W:
        notes.append(f"{label}: clipped (sprite {ow}x{oh} at x={x0} on {W}x{H})")
    sx0, sy0 = max(0, -x0), max(0, -y0)
    sx1, sy1 = min(ow, W - x0), oh
    out[y0 + sy0:y0 + sy1, x0 + sx0:x0 + sx1] = f[sy0:sy1, sx0:sx1]
    return out


def fill4(frames):
    n = len(frames)
    if n == 1: return frames * 4
    if n == 2: return [frames[0], frames[1], frames[0], frames[1]]
    if n == 3: return [frames[0], frames[1], frames[2], frames[1]]
    assert n == 4, n
    return frames


RED = [tuple(int(v) for v in C(c)[:3]) for c in ((195, 50, 44), (154, 34, 33))]


def kill_red(f):
    """Magenta holes between legs and in dirt snap to the palette's two reds: those pixels become
    transparent next to the background, the outline colour inside."""
    c = f[..., :3]
    red = np.zeros(f.shape[:2], bool)
    for r in RED:
        red |= (c == r).all(-1)
    red &= f[..., 3] > 0
    if not red.any(): return f
    a = f[..., 3] > 0
    p = np.pad(a, 1)
    touches = ~(p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:])
    f[red & touches] = 0
    f[red & ~touches] = C(tuple(OUTLINE))
    return f


def fix_fringe(f):
    """Magenta fringe that snapped to red/purple on the outer edge: make it the outline colour."""
    out_c = C(tuple(OUTLINE))
    a = f[..., 3] > 0
    p = np.pad(a, 1)
    edge = a & ~(p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:])
    c = f[..., :3].astype(int)
    red = (c[..., 0] > 2 * c[..., 1] + 10) & (c[..., 0] > 120)
    purple = (c[..., 2] > c[..., 1] + 25) & (c[..., 0] > c[..., 1] + 25)
    f[edge & (red | purple)] = out_c
    return f


def write_sheet(aid, W, H, rows, sources, fps=None, extra=""):
    """rows: list of (row name, [frames on W×H canvases])."""
    import re
    for name, _ in rows:
        assert re.match(NAME_RE, name), name
    sheet = np.concatenate([np.concatenate(fill4(fr), 1) for _, fr in rows], 0)
    common.save_to(sheet, OUT, f"{aid}.png")
    meta = {"frame": [W, H], "mirrorLeft": True, "rows": [n for n, _ in rows]}
    if fps: meta["fps"] = fps
    with open(os.path.join(OUT, f"{aid}.json"), "w") as fh:
        json.dump(meta, fh); fh.write("\n")
    manifest.append({"file": f"sprites/wild/{aid}.png", "kind": "sheet", "size": [W, H],
                     "frames": 4 * len(rows), "rows": meta["rows"], "source": sources, "notes": extra})
    return sheet


def animal(sheet, aid, W, H, scale, spec, fps=None, extra="", fix=True, keep_red=()):
    """spec: list of (row name, [(r, c, grow?), ...]). One scale for every frame. A cell with a
    grow box is a hit frame: its loose sparks are kept. Rows in keep_red keep their reds."""
    rows, srcs = [], []
    for name, cells in spec:
        fits, labels = [], []
        for cell in cells:
            r, c = cell[:2]
            grow = cell[2] if len(cell) > 2 else (0, 0, 0, 0)
            o, label = sheet.obj(r, c, grow)
            f, ax = fit_frame(o, scale, sparks=len(cell) > 2)
            if fix: f = fix_fringe(f)
            if name not in keep_red: f = kill_red(f)
            fits.append((f, ax)); labels.append(label)
            srcs.append(label.split()[-1])
        at = row_anchor(fits, W)
        if at is not None and at != W // 2:
            notes.append(f"{aid} {name}: body column {at - W // 2:+d} px from the centre so every frame fits")
        frames = [place(f, ax, W, H, f"{aid} {name} ({lb})", at) for (f, ax), lb in zip(fits, labels)]
        rows.append((name, frames))
    sh = write_sheet(aid, W, H, rows, f"{sheet.name} " + " ".join(srcs), fps, extra)
    return sh, rows


# ---------------------------------------------------------------- per-sprite colour (no palette)
def fit_q(obj, scale, colours_=10, cut=.45, drop=.25, outline=.5):
    """Block resample keeping the sprite's own colours (whites, yellows, greens of light)."""
    oh, ow = obj.shape[:2]
    nw, nh = max(1, round(ow * scale)), max(1, round(oh * scale))
    ys = np.minimum((np.arange(oh) * nh / oh).astype(int), nh - 1)
    xs = np.minimum((np.arange(ow) * nw / ow).astype(int), nw - 1)
    a = obj[..., 3] > 140
    lum = obj[..., :3].astype(float) @ np.array([.3, .59, .11])
    out = np.zeros((nh, nw, 4), np.uint8)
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
    q = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).quantize(
        colours_, method=Image.MEDIANCUT, dither=Image.NONE).convert("RGB")
    out[..., :3] = np.asarray(q) * (out[..., 3:] > 0)
    if outline:
        a2 = out[..., 3] > 0
        p = np.pad(a2, 1)
        hard = a2 & (~p[2:, 1:-1] | ~p[1:-1, 2:])
        c = out[..., :3].astype(float)
        c[hard] = c[hard] * (1 - outline) + OUTLINE * outline
        out[..., :3] = np.clip(c, 0, 255).astype(np.uint8)
    return out


def centred(f, W, H):
    out = np.zeros((H, W, 4), np.uint8)
    f = trim(f)[:H, :W]
    oh, ow = f.shape[:2]
    y0, x0 = (H - oh) // 2, (W - ow) // 2
    out[y0:y0 + oh, x0:x0 + ow] = f
    return out


def write_strip(aid, W, H, frames, source, extra="", kind="sheet", rows=("fly",)):
    st = np.concatenate(frames, 1)
    common.save_to(st, OUT, f"{aid}.png")
    if rows:
        with open(os.path.join(OUT, f"{aid}.json"), "w") as fh:
            json.dump({"frame": [W, H], "mirrorLeft": True, "rows": list(rows)}, fh); fh.write("\n")
    manifest.append({"file": f"sprites/wild/{aid}.png", "kind": kind, "size": [W, H],
                     "frames": len(frames), **({"rows": list(rows)} if rows else {}),
                     "source": source, "notes": extra})
    return st


# ---------------------------------------------------------------- reference frames for the boards
def ref_frames():
    def first(path, w, h):
        a = np.asarray(Image.open(os.path.join(ASSETS, path)).convert("RGBA"))
        return a[:h, :w].copy()
    return [first("sprites/farmer.png", 32, 32), first("sprites/animals/cow.png", 32, 32),
            first("sprites/animals/chicken.png", 24, 24)]


def strip_rows(rows):
    """One preview strip per animal: first frame of every row, side by side."""
    return np.concatenate([fr[0] for _, fr in rows], 1)


# ================================================================= v03_04a: deer, fox
def deer_fox():
    s = Sheet("v03_04a_deer_fox.jpg")
    assert [len(r) for r in s.rows] == [4, 4, 4, 5, 4, 4], [len(r) for r in s.rows]
    # deer: the longest gallop frame (row 2 #1) fills the 32 px frame
    widest = max(b[2] - b[0] for r in s.rows[:3] for b in r)
    ds = 32 / widest
    deer, drows = animal(s, "deer", 32, 32, ds, [
        ("idle-down", [(0, 0)]), ("idle-up", [(0, 1)]), ("eat-right", [(0, 2), (0, 3)]),
        ("walk-right", [(1, k) for k in range(4)]), ("run-right", [(2, k) for k in range(4)])],
        extra=f"scale {ds:.4f}: longest gallop frame = 32 px")
    # fox: shoulder height ~0.6 of the deer (a fox is much lower than a roe deer); its longest
    # run frame (tail out) then comes to ~28 px, inside the 32x24 frame
    deer_walk_h = np.mean([s.rows[1][k][3] - s.rows[1][k][1] for k in range(4)])
    fox_walk_h = np.mean([s.rows[4][k][3] - s.rows[4][k][1] for k in range(4)])
    fs = 0.62 * deer_walk_h * ds / fox_walk_h
    fox, frows = animal(s, "fox", 32, 24, fs, [
        ("idle-down", [(3, 0)]), ("idle-up", [(3, 1)]), ("sit-right", [(3, 2)]),
        ("sniff-right", [(3, 3), (3, 4)]),
        ("walk-right", [(4, k) for k in range(4)]), ("run-right", [(5, k) for k in range(4)])],
        extra=f"scale {fs:.4f}: walking fox 0.62x the deer's height")
    board(ref_frames() + [strip_rows(drows), strip_rows(frows)] +
          [np.concatenate(drows[3][1], 1), np.concatenate(drows[4][1], 1),
           np.concatenate(frows[4][1], 1), np.concatenate(frows[5][1], 1)],
          os.path.join(PREVIEW, "v03_animals_04a_deer_fox.png"), scale=4)


# ================================================================= v03_04b: hedgehog, squirrel, owl, butterflies, firefly
def small_animals():
    s = Sheet("v03_04b_small_animals.jpg")
    assert [len(r) for r in s.rows] == [7, 8, 7, 9], [len(r) for r in s.rows]
    W = lambda r: max(b[2] - b[0] for b in s.rows[r])
    hs = 16 / W(0)
    _, hrows = animal(s, "hedgehog", 16, 16, hs, [
        ("idle-down", [(0, 0)]), ("idle-up", [(0, 1)]), ("walk-right", [(0, k) for k in range(2, 6)]),
        ("curl", [(0, 6)])], extra=f"scale {hs:.4f}: walking hedgehog = 16 px")
    ss = min(16 / W(1), 16 / max(b[3] - b[1] for b in s.rows[1]))
    _, qrows = animal(s, "squirrel", 16, 16, ss, [
        ("idle-down", [(1, 0)]), ("idle-up", [(1, 1)]), ("eat-right", [(1, 2), (1, 3)]),
        ("hop-right", [(1, k) for k in range(4, 8)])], extra=f"scale {ss:.4f}: longest leap = 16 px")
    # owl: 24x32; the flying frames (wings spread) fit 24 px wide; the perched owl keeps its stump
    os_ = 24 / W(2)
    _, orows = animal(s, "owl", 24, 32, os_, [
        ("perch-down", [(2, 0)]), ("sleep-down", [(2, 1)]), ("perch-right", [(2, 2)]),
        ("fly-right", [(2, k) for k in range(3, 7)])],
        extra=f"scale {os_:.4f}: widest flying frame = 24 px; perched frames keep the small stump")
    # butterflies: one scale for the row, the open wings fill 8 px
    bw = max(s.rows[3][k][2] - s.rows[3][k][0] for k in range(6))
    bs = 8 / bw
    bflies = []
    for i, colour in enumerate(["white", "yellow", "orange"]):
        fr = []
        for k in (2 * i, 2 * i + 1):
            o, label = s.obj(3, k)
            fr.append(centred(fit_q(o, bs, colours_=8, outline=.45), 8, 8))
        bflies.append(write_strip(f"butterfly-{colour}", 8, 8, fr, f"{s.name} #3.{2*i},#3.{2*i+1}",
                                  f"frame 1 open wings (from above), frame 2 side view; scale {bs:.4f}"))
    ff, ffl = firefly(s)
    board(ref_frames() + [strip_rows(hrows), np.concatenate(hrows[2][1], 1), strip_rows(qrows),
                          np.concatenate(qrows[3][1], 1), strip_rows(orows), np.concatenate(orows[3][1], 1)]
          + bflies + [ff, ffl], os.path.join(PREVIEW, "v03_animals_04b_small_animals.png"), scale=5)


def firefly(s):
    """Body and lit abdomen only, no halo. The body (head, antennae) is resampled from the smallest
    frame; the abdomen of each frame takes the core colour of the matching source frame."""
    raw = s.rgba
    frames, lights = [], []
    # body from frame 1 (#3.6): dark head + antennae + core abdomen, halo excluded by colour
    cores = []
    for k in (6, 7, 8):
        x0, y0, x1, y1 = s.rows[3][k]
        sub = raw[y0:y1, x0:x1].astype(float)
        R, G, B = sub[..., 0], sub[..., 1], sub[..., 2]
        bright = (G > 200) & (R > 180) & (B > 120) & (sub[..., 3] > 200)
        lab, n = ndimage.label(bright)
        cx, cy = (x1 - x0) / 2, (y1 - y0) / 2
        # the core: the brightest, near-white blob in the middle
        L = R * .3 + G * .59 + B * .11
        cores.append(np.percentile(sub[bright][:, :3], 90, axis=0) if bright.any() else np.array([220, 240, 150.]))
    x0, y0, x1, y1 = s.rows[3][6]
    sub = raw[y0 - 4:y1 + 4, x0 - 4:x1 + 4].copy()
    R, G, B = (sub[..., i].astype(int) for i in range(3))
    dark = (R + G + B < 300) & (sub[..., 3] > 150)                      # head and antennae
    light = (G > 190) & (R > 150) & (B < 200) & (G - B > 30) & (sub[..., 3] > 150)   # lit abdomen
    lab, n = ndimage.label(light)
    if n > 1:
        sizes = ndimage.sum(light, lab, range(1, n + 1))
        light = lab == (np.argmax(sizes) + 1)
    keep = dark | light
    obj = sub.copy(); obj[..., 3] = np.where(keep, 255, 0)
    obj = crop(obj, (0, 0, obj.shape[1], obj.shape[0]))
    scale = 6.5 / obj.shape[0]                          # ~6 px tall bug on an 8x8 canvas
    small = fit_q(obj, scale, colours_=6, outline=0, cut=.35)
    small = trim(small)
    c = small[..., :3].astype(int)
    lit = (small[..., 3] > 0) & (c[..., 1] > 150)
    # antennae (lost at this size): one dark pixel up-left and up-right of the head
    head = np.nonzero(((small[..., 3] > 0) & ~lit).any(1))[0]
    hx = np.nonzero((small[head[0], :, 3] > 0))[0]
    pad = np.zeros((small.shape[0] + 1, small.shape[1] + 2, 4), np.uint8)
    pad[1:, 1:-1] = small
    dark = C((53, 28, 21))
    pad[0, hx.min()] = dark; pad[0, hx.max() + 2] = dark
    small = pad
    lit = np.pad(lit, ((1, 0), (1, 1)))
    levels = [np.array([150, 170, 70]), np.array([205, 235, 110]), np.array([250, 255, 205])]
    for i, lv in enumerate(levels):
        f = small.copy()
        f[lit, :3] = lv
        fc = centred(f, 8, 8)
        frames.append(fc)
        L = np.zeros_like(fc); m = (fc[..., 3] > 0) & (fc[..., 1] > 150)
        L[m] = fc[m]
        lights.append(L)
    notes.append("firefly: halo dropped; body from the dimmest source frame, abdomen recoloured "
                 "dim/medium/bright from the three source frames' light colours")
    st = write_strip("firefly", 8, 8, frames, f"{s.name} #3.6-8",
                     "3 frames dim->bright, no halo (the game adds the glow)", rows=("fly",))
    lt = write_strip("firefly.light", 8, 8, lights, f"{s.name} #3.6-8",
                     "night light: only the lit abdomen pixels of firefly.png", kind="light", rows=())
    return st, lt


# ================================================================= v03_04c: hare, boar, frog, eagle
def hare_boar_frog_eagle():
    s = Sheet("v03_04c_hare_boar_frog_eagle.jpg")
    assert [len(r) for r in s.rows] == [5, 9, 2, 4, 4, 6, 2, 8, 2, 3, 4, 2], [len(r) for r in s.rows]
    allw = lambda rs: max(b[2] - b[0] for r in rs for b in s.rows[r])
    # hare: 24x24 like the farm rabbit; sitting hare ~17 px tall, the long leap then ~23 px
    hs = min(17 / max(b[3] - b[1] for b in s.rows[0]), 23.5 / allw([0, 1, 2]))
    _, hrows = animal(s, "hare", 24, 24, hs, [
        ("idle-down", [(0, 0)]), ("idle-up", [(0, 1)]), ("idle-right", [(0, 2)]),
        ("eat-right", [(0, 3), (0, 4)]),
        ("hop-right", [(1, 0), (1, 1), (1, 2), (1, 3)]),
        ("run-right", [(1, 5), (1, 6), (1, 7), (1, 8)]),
        ("hit", [(2, 0, (6, 8, 24, 2))]), ("ko", [(2, 1)])],
        extra=f"scale {hs:.4f}: sitting hare ~17 px tall; row 2 of the sheet has 9 drawings: hop = #1.0-3, run = #1.5-8 "
              "(three long leaps + the landing crouch); #1.4 unused")
    # boar: 32x24; the charge frames are the longest
    bs = min(31 / max(b[2] - b[0] for r in (4, 5) for b in s.rows[r][:4]),
             23 / max(b[3] - b[1] for r in (3, 4, 5) for b in s.rows[r]))
    _, brows = animal(s, "boar", 32, 24, bs, [
        ("idle-down", [(3, 0)]), ("idle-up", [(3, 1)]), ("root-right", [(3, 2), (3, 3)]),
        ("walk-right", [(4, k) for k in range(4)]), ("charge-right", [(5, k) for k in range(4)]),
        ("angry-right", [(5, 4), (5, 5)]),
        ("hit", [(6, 0, (6, 12, 14, 2))]), ("ko", [(6, 1)])], keep_red=("hit",),
        extra=f"scale {bs:.4f}; root frames keep the dirt, angry frame 2 keeps the dust puff, hit keeps the sparks")
    # frog: the long hop fills 16 px; the lily pad frames use the same scale
    fs = 16 / allw([7])
    _, frows = animal(s, "frog", 16, 16, fs, [
        ("idle-down", [(7, 0)]), ("idle-up", [(7, 1)]), ("idle-right", [(7, 2)]),
        ("croak-right", [(7, 3), (7, 4)]), ("hop-right", [(7, 5), (7, 6), (7, 7)])],
        keep_red=("idle-down", "idle-up", "idle-right", "croak-right", "hop-right"),
        extra=f"scale {fs:.4f}; hop has 3 drawings, filled to 4 as a,b,c,b")
    lily = []
    for k in range(2):
        o, label = s.obj(8, k)
        # the pale blue water ring around the pad turns into dark specks: drop it; the averaging
        # block resample (import_nature.fit_px) keeps the pad a clean green disc under the frog
        c = o[..., :3].astype(int)
        o = o.copy(); o[(c[..., 2] > c[..., 1] + 10) & (c[..., 2] > c[..., 0] + 10), 3] = 0
        f = trim(fit_px(o, fs))
        lily.append(place(fix_fringe(f), int(round(body_x(o) * fs)), 16, 16, f"frog-lily ({label})"))
    lily_st = write_strip("frog-lily", 16, 16, lily, f"{s.name} #8.0,#8.1",
                          f"frog on a lily pad, 2 frames (bob); frog scale {fs:.4f}; water ring dropped", rows=("idle",))
    # eagle: widest flying frame = 31 px
    es = 31 / allw([9, 10])
    _, erows = animal(s, "eagle", 32, 32, es, [
        ("perch-down", [(9, 0)]), ("perch-right", [(9, 1)]), ("preen-right", [(9, 2)]),
        ("fly-right", [(10, k) for k in range(4)])],
        extra=f"scale {es:.4f}: widest flying frame = 31 px; perched frames keep the small stump")
    soar_s = 48 / allw([11])
    soar = []
    for k in range(2):
        o, label = s.obj(11, k)
        f, ax = fit_frame(o, soar_s)
        soar.append(centred(fix_fringe(f), 48, 32))
    soar_st = write_strip("eagle-soar", 48, 32, soar, f"{s.name} #11.0,#11.1",
                          f"seen from above, centred on the canvas; scale {soar_s:.4f}", rows=("soar",))
    board(ref_frames() + [strip_rows(hrows), np.concatenate(hrows[4][1], 1), np.concatenate(hrows[5][1], 1),
                          strip_rows(frows), np.concatenate(frows[4][1], 1), lily_st],
          os.path.join(PREVIEW, "v03_animals_04c_hare_frog.png"), scale=5)
    board(ref_frames() + [strip_rows(brows), np.concatenate(brows[4][1], 1), strip_rows(erows),
                          np.concatenate(erows[3][1], 1), soar_st],
          os.path.join(PREVIEW, "v03_animals_04c_boar_eagle.png"), scale=4)


# ================================================================= v03_08: bees
BEE_COL = {"w": (226, 234, 240), "s": (187, 205, 214), "y": (251, 214, 71), "o": (232, 171, 60),
           "k": (53, 28, 21)}
# The flying bee is ~5x4 game px: a resample of the 62 px drawing turns the yellow/black stripes
# into brown, so it is drawn from the source pose as a pixel template (facing right, like the
# drawings): wings up / wings swept back, stripes across the body, dark head on the right.
BEE_FRAMES = [[".ws..",
               ".ws..",
               "kykyk",
               ".okok"],
              [".....",
               "sw...",
               "kykyk",
               ".okok"]]
MINI_BEE = [".w.",
            "yky"]


def stamp(cv, tpl, x0, y0):
    for j, row in enumerate(tpl):
        for i, ch in enumerate(row):
            if ch != "." and 0 <= y0 + j < cv.shape[0] and 0 <= x0 + i < cv.shape[1]:
                cv[y0 + j, x0 + i] = BEE_COL[ch] + (255,)


def bees():
    s = Sheet("v03_08_bees.jpg")
    allb = [b for r in s.rows for b in r]
    # the single flying bee: the two ~62 px boxes between x 1150 and 1400
    single = sorted([b for b in allb if 1150 < b[0] < 1400 and 50 < b[2] - b[0] < 80], key=lambda b: b[0])
    assert len(single) == 2, single
    # swarm bees: ~29 px boxes right of x 1440, grouped in three clusters by x
    small = [b for b in allb if 1440 < b[0] < 1960 and 20 <= b[2] - b[0] <= 36 and 20 <= b[3] - b[1] <= 36]
    groups = [[b for b in small if lo <= b[0] < hi] for lo, hi in ((1440, 1610), (1610, 1780), (1780, 1960))]
    assert all(len(g) == 5 for g in groups), [len(g) for g in groups]
    frames = []
    for tpl in BEE_FRAMES:
        cv = np.zeros((8, 8, 4), np.uint8)
        stamp(cv, tpl, 1, 2)
        frames.append(cv)
    bee = write_strip("bee", 8, 8, frames, f"{s.name} flying bee (2 drawings)",
                      "2 frames (wing beat), 5x4 bee drawn as a pixel template after the source pose")
    # swarm: one 3x2 mini bee at the scaled position of every bee of the drawing; trails dropped
    ext = max(max(max(b[2] for b in g) - min(b[0] for b in g), max(b[3] for b in g) - min(b[1] for b in g))
              for g in groups)
    sw_s = 13 / ext
    sframes = []
    for g in groups:
        cv = np.zeros((16, 16, 4), np.uint8)
        gx = (min(b[0] for b in g) + max(b[2] for b in g)) / 2
        gy = (min(b[1] for b in g) + max(b[3] for b in g)) / 2
        for b in g:
            cx = 8 + ((b[0] + b[2]) / 2 - gx) * sw_s
            cy = 8 + ((b[1] + b[3]) / 2 - gy) * sw_s
            x0 = min(max(0, int(round(cx - 1.5))), 13); y0 = min(max(0, int(round(cy - 1))), 14)
            stamp(cv, MINI_BEE, x0, y0)
        sframes.append(cv)
    swarm = write_strip("bee-swarm", 16, 16, sframes, f"{s.name} small swarms (3 drawings, 5 bees each)",
                        "3 frames; a 3x2 mini bee at the scaled position of each of the 5 bees; dashed flight trails dropped")
    notes.append("bee, bee-swarm: drawn as pixel templates at the source poses/positions (a resample loses the stripes)")
    board(ref_frames() + [bee, swarm], os.path.join(PREVIEW, "v03_animals_08_bees.png"), scale=6)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    use_palette(no_purple=True)
    deer_fox()
    small_animals()
    hare_boar_frog_eagle()
    bees()
    with open(MANIFEST, "w") as fh:
        json.dump(manifest, fh, indent=1); fh.write("\n")
    for n in notes:
        print("note:", n)
    print("wrote", len(manifest), "files")
