"""Import the farmer, animals, item icons and UI pieces from the Gemini sheets.

Run from this folder:  python3 import_characters.py
Sources: source/farmer.jpg, animals.jpg, icons_ui.jpg, extra_sheet.jpg (hoe icon).
Writes into public/assets (see docs/ASSETS.md):
  sprites/farmer.png + farmer.json, sprites/animals/<id>.png + .json,
  items/tool.*.png, item.*.png, food.*.png, product.*.png, ui/*.png
"""
import json, math, os, sys
import common
from common import *

PREVIEW = os.environ.get("PREVIEW_DIR", "/home/claude/gem_previews")
MAGENTA = np.array([252, 4, 251.])

# ---------------------------------------------------------------- keying (soft alpha)
def key2(img, lo=45, hi=190, speck=6):
    """Magenta -> soft alpha by un-mixing the background colour, so thin dark lines
    (tool handles) survive the downscale. min(R,B)-G measures magenta without
    touching reds and pinks."""
    R, G, B = img[..., 0], img[..., 1], img[..., 2]
    m = np.minimum(R, B) - G
    a = np.clip(1 - (m - lo) / (hi - lo), 0, 1)
    a[a < .08] = 0
    F = np.clip((img - (1 - a[..., None]) * MAGENTA) / np.maximum(a[..., None], 1e-3), 0, 255)
    lab, n = ndimage.label(a > .3)
    if n:
        sizes = ndimage.sum(np.ones_like(a), lab, range(1, n + 1))
        a[np.isin(lab, np.nonzero(sizes < speck)[0] + 1)] = 0
    out = np.zeros(img.shape[:2] + (4,), np.uint8)
    out[..., :3] = F.astype(np.uint8)
    out[..., 3] = (a * 255).astype(np.uint8)
    return out

def key_light(img, box, tol=38):
    """Light, flat background (extra_sheet.jpg): flood the crop from its border."""
    x0, y0, x1, y1 = box
    sub = img[y0:y1, x0:x1]
    bgc = np.median(np.concatenate([sub[0], sub[-1], sub[:, 0], sub[:, -1]]), 0)
    d = np.sqrt(((sub - bgc) ** 2).sum(-1))
    lab, _ = ndimage.label(d < tol)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    bg = np.isin(lab, list(border))
    # soft shadow under objects: low-saturation, slightly darker than the background
    sat = sub.max(-1) - sub.min(-1)
    bg |= (d < 70) & (sat < 22) & ndimage.binary_dilation(bg, iterations=3)
    fg = ndimage.binary_opening(~bg, iterations=1)
    out = np.zeros(sub.shape[:2] + (4,), np.uint8)
    out[..., :3] = sub.astype(np.uint8); out[..., 3] = np.where(fg, 255, 0)
    return out

def trim(o):
    ys, xs = np.nonzero(o[..., 3])
    return o[ys.min():ys.max() + 1, xs.min():xs.max() + 1] if len(ys) else o

# ---------------------------------------------------------------- palette control
FULL_PAL = None
def use_palette(no_purple):
    """Snap to the shared palette; optionally without its two magenta-purples
    (they only ever come from background fringe on these sheets)."""
    global FULL_PAL
    common._PAL = None
    FULL_PAL = palette().copy()
    if no_purple:
        bad = {"#721f56", "#ab467c"}
        keep = [i for i, c in enumerate(FULL_PAL) if "#%02x%02x%02x" % tuple(int(v) for v in c) not in bad]
        common._PAL = FULL_PAL[keep]
    else:
        common._PAL = FULL_PAL

def C(rgb):
    """Palette colour nearest to an RGB triple, as RGBA."""
    return np.array(list(snap(np.array([[rgb]], float))[0, 0]) + [255], np.uint8)

def fitk(obj, scale, cut=.4, outline=True, sharpen=True):
    return trim(fit(obj, scale=scale, alpha_cut=cut, outline=outline, sharpen=sharpen))

def fit_mode(obj, scale, cut=.5, sharpen=True):
    """Downscale by taking, per output pixel, the most common palette colour of its block:
    crisper than averaging for small icons (keeps the source colours)."""
    oh, ow = obj.shape[:2]
    nw, nh = max(1, round(ow * scale)), max(1, round(oh * scale))
    im = Image.fromarray(obj, "RGBA")
    if sharpen: im = im.filter(ImageFilter.UnsharpMask(radius=1.5, percent=80, threshold=2))
    o = np.asarray(im)
    sn = snap(o[..., :3].astype(float))
    key_ = (sn[..., 0].astype(int) << 16) | (sn[..., 1].astype(int) << 8) | sn[..., 2]
    a = o[..., 3] > 127
    xs = np.linspace(0, ow, nw + 1).round().astype(int); ys = np.linspace(0, oh, nh + 1).round().astype(int)
    out = np.zeros((nh, nw, 4), np.uint8)
    for j in range(nh):
        for i in range(nw):
            bk = key_[ys[j]:ys[j+1], xs[i]:xs[i+1]]; ba = a[ys[j]:ys[j+1], xs[i]:xs[i+1]]
            if ba.mean() < cut: continue
            vals, cnt = np.unique(bk[ba], return_counts=True)
            v = vals[cnt.argmax()]
            out[j, i, :3] = [(v >> 16) & 255, (v >> 8) & 255, v & 255]; out[j, i, 3] = 255
    return add_outline(out)

# ---------------------------------------------------------------- canvas helpers
def place_at(obj, W, H, ax, dy=0):
    """Put obj on a W×H canvas: column ax of obj on the canvas centre, bottom on the bottom row."""
    out = np.zeros((H, W, 4), np.uint8)
    oh, ow = obj.shape[:2]
    x0 = W // 2 - ax; y0 = H - oh + dy
    for y in range(oh):
        for x in range(ow):
            X, Y = x0 + x, y0 + y
            if 0 <= X < W and 0 <= Y < H and obj[y, x, 3]:
                out[Y, X] = obj[y, x]
    return out

def over(dst, src):
    out = dst.copy(); m = src[..., 3] > 0; out[m] = src[m]; return out

def under(dst, src):
    out = dst.copy(); m = (src[..., 3] > 0) & (dst[..., 3] == 0); out[m] = src[m]; return out

def is_metal(px):
    r, g, b = px[..., 0].astype(int), px[..., 1].astype(int), px[..., 2].astype(int)
    L = .3 * r + .59 * g + .11 * b
    return (np.abs(r - g) < 22) & (b - r > -8) & (b - r < 50) & (L > 70) & (px[..., 3] > 0)

def anchor_x(f):
    """Body column: median x of the feet (bottom 7 rows), ignoring tool metal."""
    h = f.shape[0]
    band = f[max(0, h - 7):]
    m = (band[..., 3] > 0) & ~is_metal(band)
    xs = np.nonzero(m)[1]
    return int(round(np.median(xs))) if len(xs) else f.shape[1] // 2

# ================================================================= farmer
FS = 0.375                     # farmer.jpg scale: standing farmer 31 px tall
FW, FH = 32, 32                # frame (tools reach past 16 px)
XS = [505, 585, 670, 752, 840]
YS = [8, 104, 196, 288, 379, 471, 563, 655, 752]

def farmer_cells():
    rgba = key2(load("farmer.jpg"))
    cells = {}
    for r in range(8):
        for c in range(4):
            box = (XS[c], YS[r], XS[c + 1], YS[r + 1])
            if r == 7 and c == 2: box = (660, 655, 780, 752)       # sleeping pose spans two cells
            if r == 7 and c == 3: continue
            sub = crop(rgba, box)
            if sub[..., 3].sum() == 0: continue
            cells[(r, c)] = fitk(sub, FS)
    return cells

def hat_x(f):
    """Walk frames: centre on the hat (top 8 rows) so the body does not sway with the stride."""
    xs = np.nonzero(f[:8, :, 3])[1]
    return int(round(xs.mean()))

def frame_of(cells, rc, dx=0, by_hat=False):
    f = cells[rc]
    return place_at(f, FW, FH, (hat_x(f) if by_hat else anchor_x(f)) - dx)

def charmap(f):
    for y in range(f.shape[0]):
        s = ""
        for x in range(f.shape[1]):
            r, g, b, a = [int(v) for v in f[y, x]]
            L = .3 * r + .59 * g + .11 * b
            if a == 0: s += "."
            elif L < 45: s += "#"
            elif r > 200 and g > 180 and b > 150: s += "W"
            elif r > 150 and g < 90: s += "R"
            elif abs(r - g) < 25 and abs(g - b) < 25: s += "G"
            elif r > 180 and g > 120 and b < 110: s += "H"
            elif r > 170 and g > 110: s += "S"
            elif L < 90: s += "v"
            else: s += "o"
        print("%2d %s" % (y, s))

# ---------------------------------------------------------------- drawn tools and arms
def colours():
    return dict(
        hi=C((222, 230, 234)), metal=C((150, 163, 178)), metal_d=C((104, 110, 128)),
        wood=C((160, 100, 58)), wood_d=C((112, 64, 40)), out=C(tuple(OUTLINE)),
        shirt=C((240, 230, 210)), shirt_d=C((200, 185, 165)), skin=C((232, 180, 140)),
        vest=C((92, 52, 36)), drop=C((187, 205, 214)), drop_hi=C((250, 242, 225)))

def _pts(p, q, step=.25):
    p, q = np.array(p, float), np.array(q, float)
    n = max(1, int(np.ceil(np.abs(q - p).max() / step)))
    out = []
    for t in np.linspace(0, 1, n + 1):
        v = tuple(int(round(c)) for c in p + (q - p) * t)
        if not out or out[-1] != v: out.append(v)
    return out

def tool_pixels(kind, G, E, s=1, butt=2):
    """Pixels {(x,y): colour} of a tool held at G with its head at E (1x art)."""
    K = colours()
    G, E = np.array(G, float), np.array(E, float)
    u = (E - G) / np.linalg.norm(E - G)
    n = s * np.array([-u[1], u[0]])
    px = {}
    def put(p, col):
        px[(int(round(p[0])), int(round(p[1])))] = col
    for p in _pts(G - u * butt, E - u * .6):
        px[p] = K["wood"]
    if kind == "hoe":
        for k in np.arange(0, 3.01, .5):
            put(E + n * k - u * .8, K["metal_d"])
        for k in np.arange(0, 3.01, .5):
            put(E + n * k, K["hi"] if k >= 2.5 else K["metal"])
    elif kind == "axe":
        for k in np.arange(-1, 2.01, .5):
            for j in (0, -1):
                put(E + n * k + u * j, K["metal"] if j == 0 else K["metal_d"])
        for j in (.6, -.3, -1.2):
            put(E + n * 2.7 + u * j, K["hi"])
    elif kind == "pickaxe":
        for k in np.arange(-3.5, 3.51, .5):
            c = {0: 0, 1: 0, 2: .6, 3: 1.4}[min(3, int(abs(k)))]
            put(E + n * k - u * c, K["hi"] if k < -1.5 else K["metal"])
    elif kind == "scythe":
        for k in np.arange(0, 6.01, .5):
            p = E + n * k - u * (k * k / 9)
            put(p, K["metal"])
            if 1 <= k <= 5: put(p - u * .9, K["hi"])
    return px

def draw_pixels(canvas, px, behind=False, ring=True):
    K = colours()
    H, W = canvas.shape[:2]
    out = canvas.copy()
    if ring:
        for (x, y) in list(px):
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                q = (x + dx, y + dy)
                if q in px or not (0 <= q[0] < W and 0 <= q[1] < H): continue
                if out[q[1], q[0], 3] == 0: out[q[1], q[0]] = K["out"]
    for (x, y), col in px.items():
        if not (0 <= x < W and 0 <= y < H): continue
        if behind and canvas[y, x, 3] > 0: continue
        out[y, x] = col
    return out

def arm_pixels(shoulder, grip):
    K = colours()
    px = {}
    for (x, y) in _pts(shoulder, grip):
        px[(x, y)] = K["shirt"]; px[(x, y + 1)] = K["shirt_d"]
    gx, gy = int(round(grip[0])), int(round(grip[1]))
    for q in ((gx, gy), (gx + 1, gy), (gx, gy + 1), (gx + 1, gy + 1)):
        px[q] = K["skin"]
    return px

def hide_side_arm(f):
    """Side frame: paint the hanging arm over with the vest (the arm is redrawn raised)."""
    K = colours(); out = f.copy()
    for y in range(15, 23):
        for x in range(13, 17):
            r, g, b, a = [int(v) for v in out[y, x]]
            if a and .3 * r + .59 * g + .11 * b > 100: out[y, x] = K["vest"]
    return out

def hide_back_arms(f, raised):
    """Back frame: a raised right arm is removed (it is redrawn holding the tool);
    otherwise only the forearms go (the hands are in front of the body, out of sight)."""
    K = colours(); out = f.copy()
    if raised:
        out[14:24, 22:] = 0; out[18:24, :12] = 0
    else:
        out[19:24, :12] = 0; out[19:24, 22:] = 0
    a = out[..., 3] > 0
    for y in range(14, 24):
        for x in range(1, out.shape[1] - 1):
            if a[y, x] and (not a[y, x - 1] or not a[y, x + 1]) and (f[y, x - 1, 3] and f[y, x + 1, 3]):
                out[y, x] = K["out"]
    return out

# Tool swing poses: (grip, head end, blade side, tool drawn behind the body?, arm grip or None)
SIDE_SWING = [((12, 12), (5, 5), 1, False), ((18, 10), (24, 2), 1, False),
              ((20, 18), (28, 27), 1, False), ((19, 17), (28, 22), 1, False)]
BACK_SWING = [((22, 10), (26, 2), 1, False, True), ((20, 8), (14, 1), 1, False, True),
              ((17, 14), (10, 2), 1, True, False), ((18, 14), (23, 2), 1, True, False)]
# The sheet's own down swings, with the head replaced for the tools the sheet lacks:
# (erase circle (x, y, r), grip, head end, blade side)
HOE_SWAP = [((5, 3, 4.5), (10, 10), (5, 3), -1), ((5, 8, 4), (11, 12), (5, 7), -1),
            ((25, 27, 5), (15, 21), (24, 27), 1), ((26, 27, 5), (16, 20), (25, 26), 1)]
AXE_SWAP = [((7, 3, 4.5), (10, 10), (6, 3), -1), ((7, 6, 4), (11, 12), (6, 5), -1),
            ((25, 28, 5), (16, 22), (24, 27), 1), ((26, 27, 5), (16, 21), (25, 26), 1)]

def side_tool(base, kind, k):
    G, E, s, behind = SIDE_SWING[k]
    f = hide_side_arm(base)
    f = draw_pixels(f, tool_pixels(kind, G, E, s), behind)
    return draw_pixels(f, arm_pixels((16, 15), G), ring=True)

def back_tool(base, kind, k):
    G, E, s, behind, arm = BACK_SWING[k]
    f = hide_back_arms(base, arm)
    f = draw_pixels(f, tool_pixels(kind, G, E, s), behind)
    if arm: f = draw_pixels(f, arm_pixels((21, 15), G))
    return f

def swap_head(f, spec, kind):
    """Erase the sheet tool's head and draw another tool along the same handle."""
    (cx, cy, r), G, E, side = spec
    out = f.copy()
    H, W = f.shape[:2]
    yy, xx = np.mgrid[:H, :W]
    kill = (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r
    if cy > 16: kill |= (xx >= 22) & (yy >= 21)          # low heads sit clear of the body
    out[kill] = 0
    return draw_pixels(out, tool_pixels(kind, G, E, side, butt=0))

def can_of(f, x_min=19):
    met = is_metal(f); met[:, :x_min] = False
    dark = (f[..., :3].astype(int).sum(-1) < 200) & (f[..., 3] > 0)
    m = met | (ndimage.binary_dilation(met, iterations=1) & dark)
    out = np.zeros_like(f); out[m] = f[m]
    return out

def drops(f, can, which):
    K = colours()
    ys, xs = np.nonzero(is_metal(can))
    if not len(xs): return f
    i = xs.argmax(); tx, ty = xs[i], ys[i]
    pat = [[(1, 1), (2, 3), (0, 4), (2, 6)], [(2, 2), (0, 3), (1, 5), (3, 6)]][which]
    px = {}
    for j, (dx, dy) in enumerate(pat):
        x, y = min(FW - 1, tx + dx), min(FH - 1, ty + dy)
        px[(x, y)] = K["drop_hi"] if j % 2 else K["drop"]
    return draw_pixels(f, px, ring=False)

def farmer_sheet():
    cells = farmer_cells()
    F = lambda rc: frame_of(cells, rc)
    D, U, R = F((0, 0)), F((0, 1)), F((0, 2))
    rows = {}
    Wk = lambda rc: frame_of(cells, rc, by_hat=True)
    rows["walk-down"] = [Wk((1, k)) for k in range(4)]
    rows["walk-up"] = [Wk((2, k)) for k in range(4)]
    rows["walk-right"] = [Wk((3, k)) for k in range(4)]
    hoe = [F((4, k)) for k in range(4)]
    axe = [F((5, k)) for k in range(4)]
    for kind, down in (("hoe", hoe), ("axe", axe),
                       ("pickaxe", [swap_head(axe[k], AXE_SWAP[k], "pickaxe") for k in range(4)]),
                       ("scythe", [swap_head(hoe[k], HOE_SWAP[k], "scythe") for k in range(4)])):
        rows[f"{kind}-down"] = down
        rows[f"{kind}-up"] = [back_tool(U, kind, k) for k in range(4)]
        rows[f"{kind}-right"] = [side_tool(R, kind, k) for k in range(4)]
    W1, W2, W3, W4 = (F((6, k)) for k in range(4))
    rows["water-down"] = [W1, W1, drops(W2, can_of(W2, 17), 0), drops(W2, can_of(W2, 17), 1)]
    rows["water-right"] = [W3, W3, drops(W4, can_of(W4), 0), drops(W4, can_of(W4), 1)]
    ub = hide_back_arms(U, False)
    c3, c4 = can_of(W3), can_of(W4)
    rows["water-up"] = [under(ub, c3), under(ub, c3), drops(under(ub, c4), c4, 0), drops(under(ub, c4), c4, 1)]
    rows["harvest"] = [F((7, 0))] * 4
    rows["eat"] = [F((7, 1))] * 4
    sl = F((7, 2)); lab, n = ndimage.label(sl[..., 3] > 0)
    if n > 1:                                   # drop the floating "zz"
        sizes = ndimage.sum(np.ones(lab.shape), lab, range(1, n + 1))
        sl[lab != (np.argmax(sizes) + 1)] = 0
    rows["sleep"] = [sl] * 4
    order = ["walk-down", "walk-up", "walk-right",
             "hoe-down", "hoe-up", "hoe-right", "axe-down", "axe-up", "axe-right",
             "pickaxe-down", "pickaxe-up", "pickaxe-right", "water-down", "water-up", "water-right",
             "scythe-down", "scythe-up", "scythe-right", "harvest", "eat", "sleep"]
    sheet = np.concatenate([np.concatenate(rows[r], 1) for r in order], 0)
    # magenta fringe between the legs snaps to red: make it the outline colour
    K = colours()
    for y0 in range(0, sheet.shape[0], FH):
        band = sheet[y0 + 24:y0 + FH]
        c = band[..., :3].astype(int)
        red = (c[..., 0] > 2 * c[..., 1]) & (c[..., 0] > 120) & (band[..., 3] > 0)
        band[red] = K["out"]
    save(sheet, "sprites/farmer.png")
    meta = {"frame": [FW, FH], "fps": {"walk": 8, "tool": 12}, "mirrorLeft": True, "rows": order}
    with open(os.path.join(ASSETS, "sprites", "farmer.json"), "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")
    for i in range(0, len(order), 3):
        board([np.concatenate(rows[r], 1) for r in order[i:i + 3]], f"{PREVIEW}/chars_farmer_{i // 3}.png", scale=5)
    return rows

# ================================================================= animals
AS = 0.39                      # animals.jpg scale: a cow is ~29 px long (its grazing pose fits 32)
ANIMALS = [("chicken", 24), ("hen-brown", 24), ("chick", 24), ("duck", 24), ("cow", 32), ("cow-brown", 32),
           ("sheep", 32), ("sheep-shorn", 32), ("pig", 32), ("goat", 32), ("rabbit", 24)]
PRODUCTS = ["egg", "egg-brown", "milk", "wool", "truffle", "goat-milk", "feather"]

def centroid_x(o):
    xs = np.nonzero(o[..., 3])[1]
    return int(round(xs.mean())) if len(xs) else o.shape[1] // 2

def animals():
    src = load("animals.jpg")
    rows = components(key(src))
    rgba = key2(src)
    out = []
    for (aid, size), row in zip(ANIMALS, rows[:11]):
        assert len(row) == 8, (aid, len(row))
        fr = [fitk(crop(rgba, b, pad=3), AS) for b in row]
        for f in fr:
            assert f.shape[0] <= size and f.shape[1] <= size, (aid, f.shape)
        P = lambda f: place_at(f, size, size, centroid_x(f))
        down, up, walk, idle, eat = P(fr[0]), P(fr[1]), [P(f) for f in fr[2:6]], P(fr[6]), P(fr[7])
        sheet = np.concatenate([np.concatenate(r, 1) for r in
                                ([down] * 4, [up] * 4, walk, [idle, eat, eat, eat])], 0)
        save(sheet, f"sprites/animals/{aid}.png")
        meta = {"frame": [size, size], "mirrorLeft": True, "rows": ["idle-down", "idle-up", "walk-right", "eat-right"]}
        with open(os.path.join(ASSETS, "sprites", "animals", aid + ".json"), "w") as fh:
            json.dump(meta, fh); fh.write("\n")
        out.append(sheet)
    board(out[:4] + [out[10]], f"{PREVIEW}/chars_animals_small.png", scale=4)
    board(out[4:10], f"{PREVIEW}/chars_animals_big.png", scale=3)
    # products: their own shared scale, so the tallest fills ~14 px of a 16 px icon
    boxes = rows[11]
    objs = [crop(rgba, b, pad=3) for b in boxes]
    ps = 14 / max(max(o.shape[:2]) for o in objs)
    icons = []
    for pid, o in zip(PRODUCTS, objs):
        ic = icon16(fitk(o, ps))
        save(ic, f"items/product.{pid}.png"); icons.append(ic)
    board(icons, f"{PREVIEW}/chars_products.png", scale=8)

def icon16(o, W=16, H=16):
    """Centre an icon on a W×H canvas."""
    out = np.zeros((H, W, 4), np.uint8)
    o = o[:H, :W]
    oh, ow = o.shape[:2]
    y0, x0 = (H - oh) // 2, (W - ow) // 2
    out[y0:y0 + oh, x0:x0 + ow] = o
    return out

# ================================================================= item icons
TOOLS = ["hatchet", "tool.axe", "tool.pickaxe", "tool.scythe", "tool.watering-can", "tool.fishing-rod"]
ITEMS1 = ["item.wood", "item.stone", "item.fiber", "item.hay", "item.tree-seed", "food.apple"]
ITEMS2 = ["food.blackberry", "coin", "seed-bag", "egg", "milk", "wool", "item.basket"]

def union(a, b):
    return (min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]))

def icons():
    src = load("icons_ui.jpg")
    rows = components(key(src))
    rgba = key2(src)
    tools, bobber, items1, items2 = rows[0], rows[1][0], rows[2], rows[3]
    tools = list(tools); tools[5] = union(tools[5], bobber)
    boxes = dict(zip(TOOLS, tools)); boxes.update(zip(ITEMS1, items1)); boxes.update(zip(ITEMS2, items2))
    objs = {k: crop(rgba, b, pad=3) for k, b in boxes.items()}
    s = 15 / max(max(o.shape[:2]) for o in objs.values())      # one shared scale: the largest fills 15 px
    out = {}
    for k, o in objs.items():
        if k in ("hatchet", "seed-bag", "egg", "milk", "wool"): continue
        # mode resampling is crisper; the fibrous ones read better averaged
        f = fitk(o, s) if k in ("item.fiber", "item.hay") else trim(fit_mode(o, s))
        if k == "coin":
            out["ui/coin"] = icon16(f, 12, 12)
        else:
            out["items/" + k] = icon16(f)
    # hoe: only on the older light-background sheet; sized like the axe icon
    ex = load("extra_sheet.jpg")
    hoe = key_light(ex, (98, 525, 160, 590))
    lab, n = ndimage.label(hoe[..., 3] > 0)                     # drop the ground shadow
    sizes = ndimage.sum(np.ones(lab.shape), lab, range(1, n + 1))
    hoe[lab != np.argmax(sizes) + 1] = 0
    hoe = trim(hoe)
    axe_h = max(objs["tool.axe"].shape[:2]) * s
    out["items/tool.hoe"] = icon16(trim(fit_mode(hoe, axe_h / max(hoe.shape[:2]))))
    for k, v in out.items():
        save(v, k + ".png")
    board(list(out.values()), f"{PREVIEW}/chars_icons.png", scale=8)
    return s

# ================================================================= UI pieces (not loaded by the game yet)
def find_box(rows, x, y):
    allb = [b for r in rows for b in r]
    return min(allb, key=lambda b: abs(b[0] - x) + abs(b[1] - y))

def lum(a):
    return .3 * a[..., 0] + .59 * a[..., 1] + .11 * a[..., 2]

def resize_mid(o, W, H):
    """Reach W×H by removing or repeating the middle rows/columns (keeps borders and corners crisp)."""
    def axis(o, n, ax):
        m = o.shape[ax]
        if m == n: return o
        idx = list(range(m))
        mid = m // 2
        if m > n:
            k = m - n; idx = idx[:mid - k // 2] + idx[mid - k // 2 + k:]
        else:
            idx = idx[:mid] + [mid] * (n - m) + idx[mid:]
        return np.take(o, idx, axis=ax)
    return axis(axis(o, H, 0), W, 1)

def outline_box(o, thr=95):
    """Bounding box of the dark outline (drops outer glows)."""
    m = (lum(o.astype(float)) < thr) & (o[..., 3] > 128)
    ys, xs = np.nonzero(m)
    return o[ys.min():ys.max() + 1, xs.min():xs.max() + 1]

def erase_text(o, inset, drop=35, grow=2):
    """Replace dark text in the face of a button/label with the face colour of each row."""
    out = o.copy().astype(float)
    x0, y0, x1, y1 = inset
    face = out[y0:y1, x0:x1]
    L = lum(face)
    med = np.median(L, 1, keepdims=True)
    text = ndimage.binary_dilation(L < med - drop, iterations=grow)
    for y in range(face.shape[0]):
        ok = ~text[y]
        if ok.sum() == 0: continue
        face[y, text[y], :3] = np.median(face[y, ok, :3], 0)
    out[y0:y1, x0:x1] = face
    return out.astype(np.uint8)

def ui_fit(o, s):
    return trim(fit(o, scale=s, alpha_cut=.5, outline=False))

def ui():
    src = load("icons_ui.jpg")
    rows = components(key(src))
    rgba = key2(src)
    B = lambda x, y, pad=2: crop(rgba, find_box(rows, x, y), pad=pad)
    out = {}
    # panel: the whole one; its guide lines are wiped from the parchment with a median filter
    pan = B(369, 448)
    h, w = pan.shape[:2]
    m = int(min(h, w) * .11)                        # wooden frame thickness
    inner = pan[m:h - m, m:w - m].copy()
    for c in range(3):
        inner[..., c] = ndimage.median_filter(inner[..., c], size=13)
    pan = pan.copy(); pan[m + 6:h - m - 6, m + 6:w - m - 6] = inner[6:-6, 6:-6]
    out["panel"] = resize_mid(ui_fit(pan, 48 / min(h, w)), 48, 48)
    # slots, same scale for both; the selected one without its glow
    slot = outline_box(B(671, 454))
    ss = 20 / max(slot.shape[:2])
    out["slot"] = resize_mid(ui_fit(slot, ss), 20, 20)
    out["slot-selected"] = resize_mid(ui_fit(outline_box(B(789, 449)), ss), 20, 20)
    # buttons: text removed at full size, 48×24 (3×3 cells of 16×8)
    for name, (x, y) in (("button", (930, 457)), ("button-hover", (928, 549)), ("button-pressed", (930, 646))):
        b = outline_box(B(x, y))
        h, w = b.shape[:2]
        b = erase_text(b, (int(w * .12), int(h * .2), int(w * .88), int(h * .8)), drop=18 if "pressed" in name else 30, grow=3)
        out[name] = resize_mid(ui_fit(b, 24 / h), 48, 24)
    # bars: empty frame (label letter removed) and a full green fill sized to its hole
    bar = outline_box(B(1106, 458))
    h, w = bar.shape[:2]
    bar = erase_text(bar, (int(h * .15), int(h * .15), int(h * .85), int(h * .85)), drop=15, grow=3)
    bs = 12 / h
    frame = resize_mid(ui_fit(bar, bs), 48, 12)
    out["bar-frame"] = frame
    lab, n = ndimage.label(frame[..., 3] == 0)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])))
    holes = [i for i in range(1, n + 1) if i not in border]
    if holes:
        hole = max(holes, key=lambda i: (lab == i).sum())
        ys, xs = np.nonzero(lab == hole)
        hw, hh = xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
        box_ = frame[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        box_[lum(box_.astype(float)) > 190] = 0             # stray highlights inside the hole
    else:
        hw, hh = 34, 6
    bar2 = crop(rgba, find_box(rows, 1106, 520))
    g = bar2.astype(int)
    green = (g[..., 1] > g[..., 0] + 25) & (g[..., 1] > g[..., 2]) & (g[..., 3] > 0)
    green[:, :int(green.shape[1] * .25)] = False           # not the lightning icon
    rows_ok = np.nonzero(green.sum(1) > .5 * green.sum(1).max())[0]
    green[:rows_ok.min()] = False; green[rows_ok.max() + 1:] = False
    ys, xs = np.nonzero(green)
    strip_ = bar2[ys.min():ys.max() + 1, xs.min():xs.min() + int((xs.max() - xs.min()) * .6)]
    fill = ui_fit(strip_, hh / strip_.shape[0])
    out["bar-fill"] = resize_mid(fill, hw, hh)
    # speech bubble: 48×30 (3×3 cells of 16×10), tail inside the bottom-left cell
    bub = B(1106, 594)
    out["bubble"] = resize_mid(ui_fit(bub, 30 / bub.shape[0]), 48, 30)
    K = colours()
    for k, v in out.items():
        # JPEG/magenta leaves the dark-brown rim reddish: put the outline colour back
        a = v[..., 3] > 0
        p = np.pad(a, 1)
        edge = a & ~(p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:])
        c = v[..., :3].astype(int)
        red = (c[..., 0] > 1.8 * c[..., 1]) & (c[..., 0] > 110)
        v[edge & red] = K["out"]
        save(v, f"ui/{k}.png")
    board(list(out.values()), f"{PREVIEW}/chars_ui.png", scale=6, bg=(60, 90, 40))
    return {k: v.shape[1::-1] for k, v in out.items()}


if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    use_palette(no_purple=True)
    farmer_sheet()
    animals()
    icons()
    ui()
    print("done")
