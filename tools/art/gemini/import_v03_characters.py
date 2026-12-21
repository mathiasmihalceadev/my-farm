"""v0.3 characters: the six village NPCs, the merchant's stall and the dialogue portraits.

Run from this folder:  python3 import_v03_characters.py
Sources (tools/art/gemini/source):
  v03_09a_forester.jpg ... v03_09f_merchant.jpg   NPC sheets: row 1 standing down/up/right,
                                                   rows 2-4 walk down/up/right x4 (child: row 5 crying x2,
                                                   merchant: his market stall at the far right of row 1)
  v03_11a_portraits.jpg                            7 rows (forester .. merchant, farmer) x neutral/happy/worried
Writes (public/assets, see docs/ASSETS.md):
  sprites/npc/<id>.png + <id>.json   32x32 frames, 4 columns, rows idle-down/up/right, walk-down/up/right (+cry)
  sprites/npc/merchant.light.png     the lantern's glass, same layout as merchant.png (night light)
  sprites/places/merchant-stall.png  48x48, bottom-centre
  ui/portraits/<id>.png              3 frames of 48x48 (neutral, happy, worried), opaque cream background
Previews in preview/v03_characters_*.png, manifest in manifests/v03_characters.json.

Pipeline (as import_characters.py): soft magenta key (key2), edge colours taken from the solid
interior (kills the JPEG magenta bleed), one scale per character from the height of the standing figure
(props such as rods, poles and crooks excluded; lowered a little if a frame would not fit 32x32), box
resample after an unsharp mask, leftover magenta cast -> outline colour, colours quantized per character
(32, shared by all its frames: the shared palette turns the forester's sage coat blue-grey, the
fisherman's blue shirt grey and canes red), selective outline. The standing frames are centred on the
crown of the hat; each walk frame is overlaid on the standing frame of its direction (head, shoulders,
props carried high) so the body does not sway; feet on the bottom row. A prop that would leave the
frame is shortened from its tip (rows/columns holding only a few prop pixels), never cut mid-way.
"""
import json, math, os
import common
from common import *
from import_characters import key2, use_palette, place_at, trim

OUT_PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v03_characters.json")
FW = FH = 32
ROWS = ["idle-down", "idle-up", "idle-right", "walk-down", "walk-up", "walk-right"]

# id, sheet, target height of the standing figure (px, props excluded), colour mode ("quant" per character | "palette" shared)
NPCS = [
    ("forester", "v03_09a_forester.jpg", 31, "quant"),
    ("herbwoman", "v03_09b_herbwoman.jpg", 29, "quant"),
    ("fisherman", "v03_09c_fisherman.jpg", 31, "quant"),
    ("shepherd", "v03_09d_shepherd.jpg", 32, "quant"),
    ("child", "v03_09e_child.jpg", 24, "quant"),
    ("merchant", "v03_09f_merchant.jpg", 31, "quant"),
]
PORTRAITS = ["forester", "herbwoman", "fisherman", "shepherd", "child", "merchant", "farmer"]

manifest = []
notes = []


# ---------------------------------------------------------------- measuring the figure in the source
def runs(row):
    xs = np.nonzero(row)[0]
    if not len(xs): return []
    out, st, pv = [], xs[0], xs[0]
    for x in xs[1:]:
        if x != pv + 1: out.append((st, pv)); st = x
        pv = x
    out.append((st, pv))
    return out


def widest(row):
    r = runs(row)
    return max(r, key=lambda t: t[1] - t[0]) if r else None


def person_top(a, frac=.2):
    """First row with a wide run centred over the feet: skips thin props (rod tips, pole forks,
    lanterns, feathers) that stick up above the hat or beside it."""
    h, w = a.shape
    band = a[int(h * .92):]
    fc = np.median(np.nonzero(band)[1]) if band.any() else w / 2
    wid = [(lambda t: 0 if t is None else t[1] - t[0] + 1)(widest(r)) for r in a]
    thr = frac * max(wid)
    for y in range(h):
        for q in runs(a[y]):
            if q[1] - q[0] + 1 >= thr and abs((q[0] + q[1]) / 2 - fc) <= .22 * w:
                return y, q
    return 0, (0, w - 1)


def head_cx(a, top, q0, k):
    """Centre x of the hat crown: follow the run found at the top row down k rows (stops where it
    merges with something much wider, like the merchant's bedroll)."""
    c, w0, cs = (q0[0] + q0[1]) / 2, q0[1] - q0[0] + 1, []
    for y in range(top, min(a.shape[0], top + k)):
        r = [q for q in runs(a[y]) if q[0] - 2 <= c <= q[1] + 2]
        if not r: break
        q = r[0]
        if q[1] - q[0] + 1 > 1.8 * w0: break
        c = (q[0] + q[1]) / 2; cs.append(c)
    return float(np.mean(cs)) if cs else c


def align_x(ref, f, frac=.45, step=2):
    """Horizontal shift (source px) that best overlays the upper part (head, shoulders, pack, props
    carried high) of frame f on the reference frame ref, each taken from its own figure top."""
    def part(fr):
        a = fr.src[..., 3] > 128
        return a[fr.top:fr.top + int(fr.height * frac):step, ::step]
    A, B = part(ref), part(f)
    h = min(A.shape[0], B.shape[0]); A, B = A[:h], B[:h]
    best, bs = -1, 0
    for s in range(-B.shape[1], A.shape[1]):
        # B shifted by s columns against A
        a0, a1 = max(0, s), min(A.shape[1], s + B.shape[1])
        if a1 - a0 < 4: continue
        inter = (A[:, a0:a1] & B[:, a0 - s:a1 - s]).sum()
        union = A.sum() + B.sum() - inter
        v = inter / union
        if v > best: best, bs = v, s
    return bs * step, best


# ---------------------------------------------------------------- resampling
def fit_raw(obj, scale, cut=.4, percent=110):
    """Resample to the game grid, unsnapped (as common.fit: premultiplied box filter after an unsharp
    mask, which keeps eyes and thin dark lines readable). Returns float RGB and a crisp alpha mask."""
    oh, ow = obj.shape[:2]
    nw, nh = max(1, round(ow * scale)), max(1, round(oh * scale))
    a = obj[..., 3:4].astype(float) / 255
    pre = np.concatenate([obj[..., :3] * a, a * 255], -1).astype(np.uint8)
    im = Image.fromarray(pre, "RGBA").filter(ImageFilter.UnsharpMask(radius=1.6, percent=percent, threshold=2))
    small = np.asarray(im.resize((nw, nh), Image.BOX)).astype(float)
    alpha = small[..., 3] / 255
    rgb = np.where(alpha[..., None] > 0, small[..., :3] / np.maximum(alpha[..., None], 1e-6), 0)
    return np.clip(rgb, 0, 255), alpha >= cut


def demagenta_raw(col, al):
    """Pixels with a magenta cast (JPEG fringe between legs, under arms): on an edge they become the
    outline colour, inside they lose the cast."""
    m = np.minimum(col[..., 0], col[..., 2]) - col[..., 1]
    p = np.pad(al, 1)
    edge = al & ~(p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:])
    bad = al & (m > 12)
    out = col.copy()
    out[bad & edge] = OUTLINE
    inner = bad & ~edge
    for c in (0, 2):
        out[..., c] = np.where(inner, out[..., c] - (m - 6), out[..., c])
    return np.clip(out, 0, 255)


def to_rgba(col, al, outline=True):
    out = np.zeros(al.shape + (4,), np.uint8)
    out[..., :3] = snap(np.clip(col, 0, 255)) * al[..., None]
    out[..., 3] = al * 255
    if outline: out = add_outline(out)
    return out


def char_palette(cols, n, extra=8, far=20.):
    """Per-character palette, shared by all frames of the character so colours do not flicker:
    median cut to n - extra colours, then up to `extra` more for the pixels the first pass serves badly
    (small distinct accents: a blue shirt, embroidery, herbs in a basket), plus the outline colour."""
    px = np.concatenate([c[a] for c, a in cols]).astype(np.uint8)
    def mc(p, k):
        q = Image.fromarray(p[None, :, :]).quantize(k, method=Image.MEDIANCUT, dither=Image.NONE)
        return np.array(q.getpalette()[:3 * k], float).reshape(-1, 3)
    pal = mc(px, n - extra)
    w = np.array([.3, .59, .11]) * 3
    d = np.sqrt(((((px[:, None, :].astype(float) - pal[None]) ** 2) * w).sum(-1)).min(1))
    rest = px[d > far]
    if len(rest) >= 6:
        pal = np.concatenate([pal, mc(rest, min(extra, max(1, len(rest) // 6)))])
    return np.concatenate([pal, OUTLINE[None].astype(float)])


# ---------------------------------------------------------------- frames
def clean_edges(rgba, erode=2, reach=5):
    """JPEG chroma bleed tints the soft edge of every shape (and the opaque pixels next to it) towards
    magenta, which the box filter then mixes into thin props (red inside the crook's hook, pink between
    the legs). Give every edge pixel the colour of the nearest solid pixel instead; alpha is kept."""
    a = rgba[..., 3]
    core = ndimage.binary_erosion(a >= 230, iterations=erode)
    d, (iy, ix) = ndimage.distance_transform_edt(~core, return_indices=True)
    fix = (a > 0) & ~core & (d <= reach)
    out = rgba.copy()
    out[fix, :3] = rgba[iy[fix], ix[fix], :3]
    return out


def sheet_frames(name):
    rgba = clean_edges(key2(load(name)))
    rows = components(rgba, min_area=400, merge=6)
    return rgba, rows


def cut_box(rgba, b, pad=2):
    x0, y0, x1, y1 = b
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    sub = rgba[y0:y1 + pad, x0:x1 + pad].copy()
    ys, xs = np.nonzero(sub[..., 3] > 128)
    return sub[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


class Frame:
    def __init__(self, src):
        self.src = src
        a = src[..., 3] > 128
        self.top, q = person_top(a)
        self.height = a.shape[0] - self.top          # figure height: hat crown to the feet
        self.cx = head_cx(a, self.top, q, max(4, int(self.height * .05)))
        # glowing glass (the merchant's lantern): bright warm blobs beside the figure, not over the feet
        # (faces and shirts have the same colours, but they are always above the feet)
        c = src[..., :3].astype(int)
        g = a & (c[..., 0] > 235) & (c[..., 1] > 195) & (c[..., 2] > 90) & (c[..., 2] < 200) & (c[..., 0] - c[..., 2] > 55)
        fx = np.nonzero(a[int(a.shape[0] * .93):].any(0))[0]
        lab, n = ndimage.label(ndimage.binary_dilation(g, iterations=4))
        self.glow = np.zeros_like(a)
        for i in range(1, n + 1):
            xs = np.nonzero((lab == i).any(0))[0]
            if xs.min() > fx.max() + 10 or xs.max() < fx.min() - 10:
                self.glow |= g & (lab == i)


def shorten(obj, ax, top):
    """Fit a sprite into 32x32 without cutting through anything: a prop that sticks out (rod tip, pole
    forks) is shortened from its tip, one row/column at a time, and only where that row/column holds a
    few prop pixels and nothing of the figure. Returns obj, ax, top, rows removed, columns removed."""
    rr = cc = 0
    while obj.shape[0] > FH and top > 0 and (obj[0, :, 3] > 0).sum() <= 8:
        obj = obj[1:]; top -= 1; rr += 1
    while ax > FW // 2 and (obj[:, 0, 3] > 0).sum() <= 4:
        obj = obj[:, 1:]; ax -= 1; cc += 1
    while obj.shape[1] - ax > FW // 2 and (obj[:, -1, 3] > 0).sum() <= 4:
        obj = obj[:, :-1]; cc += 1
    return obj, ax, top, rr, cc


def red_specks(f):
    """JPEG chroma bleed of the magenta background leaves a few px of saturated red on thin brown props
    (inside the crook's hook, along a cane, between the legs) that no colour test can tell from real red.
    Real reds are larger patches (caps, sashes) or sit on cream, skin or blue (embroidery, vest
    patterns): keep those. A small red bit surrounded only by dark warm browns or background takes the
    most common colour around it (the outline colour on the silhouette edge)."""
    c = f[..., :3].astype(int); a = f[..., 3] > 0
    red = a & (c[..., 0] > 1.7 * c[..., 1]) & (c[..., 0] > 1.5 * c[..., 2]) & (c[..., 0] > 90)
    lum = c @ np.array([.3, .59, .11])
    lab, n = ndimage.label(red, structure=np.ones((3, 3)))
    out = f.copy(); k = 0
    outline = np.array(list(snap(OUTLINE[None, None].astype(float))[0, 0]) + [255], np.uint8)
    for i in range(1, n + 1):
        m = lab == i
        if m.sum() > 5: continue
        ring = ndimage.binary_dilation(m, structure=np.ones((3, 3))) & ~m
        ro = ring & a & ~red
        warm_dark = (lum[ro] < 120) & (c[ro][:, 0] >= c[ro][:, 2] - 8)
        if not warm_dark.all(): continue
        if (ring & ~a).any() or not ro.any():
            out[m] = outline
        else:
            cols, cnt = np.unique(f[ro].reshape(-1, 4), axis=0, return_counts=True)
            out[m] = cols[cnt.argmax()]
        k += int(m.sum())
    return out, k


def magenta_left(img):
    c = img[..., :3].astype(int)
    return int(((np.minimum(c[..., 0], c[..., 2]) - c[..., 1] > 12) & (img[..., 3] > 0)).sum())


def render(nid, frames, scale, mode):
    """All frames of one character at one scale. Returns placed frames, notes, and whether all fit."""
    raw = [[(lambda cr: (demagenta_raw(*cr), cr[1]))(fit_raw(f.src, scale)) for f in r] for r in frames]
    if mode == "quant":
        common._PAL = char_palette([c for r in raw for c in r], 32)
    else:
        use_palette(no_purple=True)
    placed, report, ok = [], [], True
    for ri, (r, rf) in enumerate(zip(raw, frames)):
        pr = []
        for ci, ((col, al), f) in enumerate(zip(r, rf)):
            obj, k = red_specks(to_rgba(col, al))
            oh, ow = f.src.shape[:2]
            nh, nw = al.shape
            gl = np.asarray(Image.fromarray(f.glow.astype(np.uint8) * 255).resize((nw, nh), Image.BOX)) > 60
            obj = np.concatenate([obj, (gl & al)[..., None].astype(np.uint8) * 255], -1)
            ys, xs = np.nonzero(obj[..., 3])
            obj = obj[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
            ax = int(round((f.cx + .5) * nw / ow - .5)) - xs.min()
            top = int(round(f.top * nh / oh)) - ys.min()
            obj, ax, top, dr, dc = shorten(obj, ax, top)
            if dr or dc: report.append(f"{ROWNAME(ri, ci)} prop shortened by {dr} rows/{dc} cols")
            lost = (max(0, obj.shape[0] - FH), max(0, ax - FW // 2), max(0, obj.shape[1] - ax - FW // 2))
            if any(lost): ok = False; report.append(f"{ROWNAME(ri, ci)} clipped {lost}")
            pr.append(place_n(obj, FW, FH, ax))
        placed.append(pr)
    return placed, report, ok


def place_n(obj, W, H, ax):
    """place_at for any number of channels (RGBA + the glow mask)."""
    out = np.zeros((H, W, obj.shape[2]), np.uint8)
    oh, ow = obj.shape[:2]
    x0, y0 = W // 2 - ax, H - oh
    sx0, sy0 = max(0, -x0), max(0, -y0)
    sx1, sy1 = min(ow, W - x0), min(oh, H - y0)
    sub = obj[sy0:sy1, sx0:sx1]
    dst = out[y0 + sy0:y0 + sy1, x0 + sx0:x0 + sx1]
    m = sub[..., 3] > 0
    dst[m] = sub[m]
    return out


def build_npc(nid, sheet, target, mode):
    rgba, rows = sheet_frames(sheet)
    exp = [3, 4, 4, 4] + ([2] if nid == "child" else [])
    got = [len(r) for r in rows]
    stall_box = None
    if nid == "merchant":
        stall_box = rows[0][-1]; rows[0] = rows[0][:-1]; got[0] -= 1
    assert got == exp, (nid, got)
    frames = [[Frame(cut_box(rgba, b)) for b in r] for r in rows]
    # walk frames: centred on the same point as the standing frame of their direction, found by
    # overlaying their upper part on it (no sway, and props carried high do not pull the centre)
    for ri in (1, 2, 3):
        ref = frames[0][ri - 1]
        for f in frames[ri]:
            sh, _ = align_x(ref, f)
            f.cx = ref.cx - sh
    ref = frames[0][0]                               # standing, facing down
    scale = target / ref.height
    for _ in range(12):
        placed, report, ok = render(nid, frames, scale, mode)
        if ok: break
        scale *= .985
    else:
        raise SystemExit(f"{nid}: frames do not fit 32x32")
    if not math.isclose(scale, target / ref.height):
        report.insert(0, f"scale lowered to fit 32x32 (figure {ref.height * scale:.1f} px instead of {target})")
    use_palette(no_purple=True)
    # final 1 px touch: rounding can leave a walk frame one pixel off its standing frame
    for ri in (1, 2, 3):
        R = placed[0][ri - 1][..., 3] > 0
        rt = np.nonzero(R.any(1))[0][0]
        A = R[rt:rt + 12]
        for k, f in enumerate(placed[ri]):
            F = f[..., 3] > 0
            ft = np.nonzero(F.any(1))[0][0]
            B = F[ft:ft + 12]
            iou = lambda d: (np.roll(B, d, 1) & A).sum() / max(1, (np.roll(B, d, 1) | A).sum())
            d = max((0, 1, -1, 2, -2), key=lambda d: (round(iou(d), 3), -abs(d)))
            wrap = F[:, :-d] if d < 0 else F[:, FW - d:]
            if d and not wrap.any():
                placed[ri][k] = np.roll(f, d, 1)
    glow = [[f[..., 4] for f in r] for r in placed]
    placed = [[f[..., :4].copy() for f in r] for r in placed]
    # rows of the sheet
    idle = placed[0]
    out = {"idle-down": [idle[0]] * 4, "idle-up": [idle[1]] * 4, "idle-right": [idle[2]] * 4,
           "walk-down": placed[1], "walk-up": placed[2], "walk-right": placed[3]}
    gi = glow[0]
    gout = {"idle-down": [gi[0]] * 4, "idle-up": [gi[1]] * 4, "idle-right": [gi[2]] * 4,
            "walk-down": glow[1], "walk-up": glow[2], "walk-right": glow[3]}
    order = list(ROWS)
    if nid == "child":
        a, b = placed[4]
        out["cry"] = [a, b, a, b]; order.append("cry")
    sheet_img = np.concatenate([np.concatenate(out[r], 1) for r in order], 0)
    save(sheet_img, f"sprites/npc/{nid}.png")
    meta = {"frame": [FW, FH], "fps": {"walk": 8}, "mirrorLeft": True, "rows": order}
    with open(os.path.join(ASSETS, "sprites", "npc", nid + ".json"), "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")
    hs = [int((f[..., 3] > 0).any(1).sum()) for f in (idle[0],)]
    ws = int((idle[0][..., 3] > 0).any(0).sum())
    manifest.append({"file": f"sprites/npc/{nid}.png", "kind": "sheet", "size": [FW * 4, FH * len(order)],
                     "frames": 4, "rows": order, "source": sheet,
                     "notes": f"scale {scale:.4f} (standing figure {ref.height} src px -> {target} px); "
                              f"idle-down {hs[0]}x{ws} px; colours {'per-character 32' if mode == 'quant' else 'shared palette'}"
                              + ("; " + "; ".join(report) if report else "")})
    print(f"{nid}: scale {scale:.4f}, idle-down {hs[0]}x{ws}, magenta-ish px left: {magenta_left(sheet_img)}", *report, sep="\n  ")
    if nid == "merchant":
        lantern_light(out, gout, order)
    return out, order, rgba, stall_box, scale


def ROWNAME(ri, ci):
    return ["idle", "walk-down", "walk-up", "walk-right", "cry"][ri] + (f"#{ci}" if ri else ["-down", "-up", "-right"][ci])


# ---------------------------------------------------------------- merchant extras
def lantern_light(out, gout, order):
    """Night light: only the lantern's glass, same layout as the sheet."""
    light = np.zeros((FH * len(order), FW * 4, 4), np.uint8)
    for i, r in enumerate(order):
        for k, (f, g) in enumerate(zip(out[r], gout[r])):
            m = (g > 0) & (f[..., 3] > 0)
            light[i * FH:(i + 1) * FH, k * FW:(k + 1) * FW][m] = f[m]
    save(light, "sprites/npc/merchant.light.png")
    manifest.append({"file": "sprites/npc/merchant.light.png", "kind": "light", "size": list(light.shape[1::-1]),
                     "frames": 4, "rows": order, "source": "v03_09f_merchant.jpg",
                     "notes": f"lantern glass of merchant.png only ({int((light[..., 3] > 0).sum())} px over all frames); "
                              "same layout as the sheet; the lantern is not visible in the right-facing rows"})
    return light


def stall(rgba, box):
    src = cut_box(rgba, box)
    scale = 47 / max(src.shape[:2])
    col, al = fit_raw(src, scale)
    col = demagenta_raw(col, al)
    common._PAL = char_palette([(col, al)], 32)
    obj = trim(to_rgba(col, al))
    use_palette(no_purple=True)
    img = common.place(obj, 48, 48)
    save(img, "sprites/places/merchant-stall.png")
    manifest.append({"file": "sprites/places/merchant-stall.png", "kind": "sprite", "size": [48, 48],
                     "source": "v03_09f_merchant.jpg row 1 #4",
                     "notes": f"scale {scale:.4f}, {obj.shape[1]}x{obj.shape[0]} px, bottom-centre; colours per sprite (32)"})
    return img


# ---------------------------------------------------------------- portraits
def portraits():
    img = load("v03_11a_portraits.jpg")
    rgba = key2(img)
    rows = components(rgba, min_area=4000, merge=2)
    assert [len(r) for r in rows] == [3] * 7, [len(r) for r in rows]
    strips = {}
    for pid, row in zip(PORTRAITS, rows):
        frames = []
        for b in row:
            x0, y0, x1, y1 = b
            sub = img[y0:y1, x0:x1]
            # tight box of the opaque square, 3 px in from the JPEG-blended edge
            a = rgba[y0:y1, x0:x1, 3] > 200
            ys = np.nonzero(a.mean(1) > .9)[0]; xs = np.nonzero(a.mean(0) > .9)[0]
            sy0, sy1, sx0, sx1 = ys.min() + 3, ys.max() - 2, xs.min() + 3, xs.max() - 2
            h, w = sy1 - sy0, sx1 - sx0
            s = min(h, w)                                    # square: trim the longer side evenly
            sy0 += (h - s) // 2; sx0 += (w - s) // 2
            sq = sub[sy0:sy0 + s, sx0:sx0 + s].astype(np.uint8)
            im = Image.fromarray(sq).filter(ImageFilter.UnsharpMask(radius=2, percent=70, threshold=2))
            small = im.resize((48, 48), Image.LANCZOS)
            q = small.quantize(32, method=Image.MEDIANCUT, dither=Image.NONE).convert("RGB")
            f = np.zeros((48, 48, 4), np.uint8); f[..., :3] = np.asarray(q); f[..., 3] = 255
            frames.append(f)
        strip_ = np.concatenate(frames, 1)
        save(strip_, f"ui/portraits/{pid}.png")
        strips[pid] = strip_
        manifest.append({"file": f"ui/portraits/{pid}.png", "kind": "ui", "size": [144, 48], "frames": 3,
                         "rows": ["neutral", "happy", "worried"], "source": f"v03_11a_portraits.jpg row {PORTRAITS.index(pid) + 1}",
                         "notes": "cream square cropped 3 px inside its edge, longer side trimmed to a square, "
                                  "Lanczos to 48x48, 32 colours per portrait, opaque"})
    return strips


# ---------------------------------------------------------------- previews
def grid(rows_, gap=4):
    """rows_: list of lists of RGBA frames -> one RGBA image (transparent gaps)."""
    W = max(sum(f.shape[1] + gap for f in r) for r in rows_)
    H = sum(max(f.shape[0] for f in r) + gap for r in rows_)
    out = np.zeros((H, W, 4), np.uint8); y = 0
    for r in rows_:
        x = 0; h = max(f.shape[0] for f in r)
        for f in r:
            out[y + h - f.shape[0]:y + h, x:x + f.shape[1]] = f; x += f.shape[1] + gap
        y += h + gap
    return out


def farmer_rows():
    s = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "farmer.png")).convert("RGBA"))
    rows = json.load(open(os.path.join(ASSETS, "sprites", "farmer.json")))["rows"]
    R = lambda n: [s[rows.index(n) * 32:(rows.index(n) + 1) * 32, k * 32:(k + 1) * 32] for k in range(4)]
    return R("walk-down"), R("walk-right"), s[0:32, 0:32]


def main():
    os.makedirs(OUT_PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    use_palette(no_purple=True)
    fdown, fright, f0 = farmer_rows()
    blank = np.zeros((32, 32, 4), np.uint8)
    idles = [f0]
    for nid, sheet, target, mode in NPCS:
        out, order, rgba, sbox, scale = build_npc(nid, sheet, target, mode)
        lines = [[f0, blank] + fdown[:1] + fright[:1]]
        for r in order:
            far = fright[0] if r.endswith("right") else fdown[0]
            lines.append([far, blank] + out[r])
        lines.append(fdown + [blank] + fright)
        board([grid(lines)], os.path.join(OUT_PREVIEW, f"v03_characters_{nid}.png"), scale=5)
        idles.append(out["idle-down"][0])
        if nid == "merchant":
            light = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "npc", "merchant.light.png")))
            st = stall(rgba, sbox)
            board([f0, st, light[:32, :128]], os.path.join(OUT_PREVIEW, "v03_characters_stall.png"), scale=5)
    board([grid([idles])], os.path.join(OUT_PREVIEW, "v03_characters_idle.png"), scale=6)
    strips = portraits()
    board([grid([[f0]] + [[strips[p]] for p in PORTRAITS])], os.path.join(OUT_PREVIEW, "v03_characters_portraits.png"), scale=4)
    with open(MANIFEST, "w") as fh:
        json.dump(manifest, fh, indent=1); fh.write("\n")
    print("done")


if __name__ == "__main__":
    main()
