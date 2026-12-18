"""Shared import pipeline for the Gemini sprite sheets (JPEG on a magenta background).

Every importer script uses these helpers so all assets come out the same way:
  key()        magenta background -> alpha, with the pink fringe removed
  components() find the separate objects on a sheet, in reading order
  fit()        resample an object onto the game's 16 px grid at a target size,
               snap its colours to the shared palette, crisp alpha
  save()/sheet() write RGBA PNGs following docs/ASSETS.md (bottom-centre anchor)

Usage from a script:  from common import *
"""
import json, os
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "source")
ASSETS = os.path.join(HERE, "..", "..", "..", "public", "assets")
PALETTE_FILE = os.path.join(HERE, "palette.json")
OUTLINE = np.array([38, 24, 18], np.uint8)

# ---------------------------------------------------------------- loading and keying
def load(name):
    """RGB float array of a source sheet (name without folder)."""
    return np.asarray(Image.open(os.path.join(SRC, name)).convert("RGB")).astype(float)

def key(img, strength=1.0):
    """Magenta background -> RGBA uint8. Removes the pink fringe left by JPEG and anti-aliasing."""
    R, G, B = img[..., 0], img[..., 1], img[..., 2]
    mag = (R + B) / 2 - G                      # how magenta a pixel is
    bg = (mag > 95 * strength) & (R > 120) & (B > 120)
    bg = ndimage.binary_opening(bg, iterations=1) | (mag > 140)
    near = ndimage.binary_dilation(bg, iterations=2) & ~bg
    fringe = near & (mag > 24)                 # pinkish pixels touching the background
    bg = bg | fringe
    fg = ~bg
    fg = ndimage.binary_opening(fg, iterations=1)
    out = np.zeros(img.shape[:2] + (4,), np.uint8)
    col = img.copy()
    edge = fg & ndimage.binary_dilation(bg, iterations=2)
    excess = np.clip((col[..., 0] + col[..., 2]) / 2 - col[..., 1] - 6, 0, None)
    for c in (0, 2):
        col[..., c] = np.where(edge, col[..., c] - excess, col[..., c])
    out[..., :3] = np.clip(col, 0, 255).astype(np.uint8)
    out[..., 3] = np.where(fg, 255, 0)
    return out

def components(rgba, min_area=40, merge=3):
    """Bounding boxes (x0, y0, x1, y1) of separate objects, sorted in reading order (rows, then x)."""
    a = rgba[..., 3] > 0
    lab, n = ndimage.label(ndimage.binary_dilation(a, iterations=merge))
    boxes = []
    for sl in ndimage.find_objects(lab):
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        if (a[y0:y1, x0:x1]).sum() >= min_area:
            boxes.append((x0, y0, x1, y1))
    boxes.sort(key=lambda b: (b[1] + b[3]) / 2)
    rows, cur = [], []
    for b in boxes:
        if cur and (b[1] + b[3]) / 2 - (cur[-1][1] + cur[-1][3]) / 2 > max(12, (b[3] - b[1]) * .45):
            rows.append(cur); cur = []
        cur.append(b)
    if cur: rows.append(cur)
    return [sorted(r, key=lambda b: b[0]) for r in rows]

def crop(rgba, box, pad=0):
    x0, y0, x1, y1 = box
    sub = rgba[max(0, y0 - pad):y1 + pad, max(0, x0 - pad):x1 + pad].copy()
    ys, xs = np.nonzero(sub[..., 3])
    return sub[ys.min():ys.max() + 1, xs.min():xs.max() + 1] if len(ys) else sub

def preview_boxes(rgba, rows, path, scale=1):
    """Debug image with numbered boxes, to map objects to names."""
    from PIL import ImageDraw
    im = Image.fromarray(rgba[..., :3]).convert("RGB")
    d = ImageDraw.Draw(im)
    for r, row in enumerate(rows):
        for c, b in enumerate(row):
            d.rectangle(b, outline=(0, 255, 0))
            d.text((b[0] + 1, b[1] + 1), f"{r}.{c}", fill=(255, 255, 0))
    im.resize((im.width * scale, im.height * scale)).save(path)

# ---------------------------------------------------------------- palette
_PAL = None
def palette():
    global _PAL
    if _PAL is None:
        _PAL = np.array([[int(h[i:i + 2], 16) for i in (1, 3, 5)] for h in json.load(open(PALETTE_FILE))["colors"]], float)
    return _PAL

def build_palette(names, n=64, seed=0):
    """k-means palette from the foreground of the given sheets; saved to palette.json."""
    from sklearn.cluster import KMeans
    px = []
    for nm in names:
        rgba = key(load(nm))
        inner = ndimage.binary_erosion(rgba[..., 3] > 0, iterations=2)
        f = rgba[inner][:, :3]
        rng = np.random.default_rng(seed)
        px.append(f[rng.choice(len(f), size=min(len(f), 60000), replace=False)])
    X = np.concatenate(px).astype(float)
    km = KMeans(n_clusters=n, n_init=4, random_state=seed).fit(X)
    cols = sorted(km.cluster_centers_.tolist(), key=lambda c: (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]))
    hexes = ["#%02x%02x%02x" % tuple(int(round(v)) for v in c) for c in cols]
    json.dump({"colors": hexes}, open(PALETTE_FILE, "w"), indent=1)
    global _PAL; _PAL = None
    return hexes

def snap(rgb):
    """Nearest palette colour (weighted RGB distance) for an (..., 3) array."""
    P = palette()
    w = np.array([.3, .59, .11]) * 3
    flat = rgb.reshape(-1, 3).astype(float)
    d = (((flat[:, None, :] - P[None, :, :]) ** 2) * w).sum(-1)
    return P[d.argmin(1)].reshape(rgb.shape).astype(np.uint8)

# ---------------------------------------------------------------- resampling
def fit(obj, w=None, h=None, scale=None, sharpen=True, outline=True, alpha_cut=.5):
    """Resample an object (RGBA) to the game grid.
    Give a target box (w, h: the object is scaled to fit inside, aspect kept) or an explicit scale."""
    oh, ow = obj.shape[:2]
    if scale is None:
        scale = min((w or 1e9) / ow, (h or 1e9) / oh)
    nw, nh = max(1, round(ow * scale)), max(1, round(oh * scale))
    a = obj[..., 3:4].astype(float) / 255
    pre = np.concatenate([obj[..., :3] * a, a * 255], -1).astype(np.uint8)
    im = Image.fromarray(pre, "RGBA")
    if sharpen:
        im = im.filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))
    small = np.asarray(im.resize((nw, nh), Image.BOX)).astype(float)
    alpha = small[..., 3] / 255
    rgb = np.where(alpha[..., None] > 0, small[..., :3] / np.maximum(alpha[..., None], 1e-6), 0)
    out = np.zeros((nh, nw, 4), np.uint8)
    keep = alpha >= alpha_cut
    out[..., :3] = snap(np.clip(rgb, 0, 255))
    out[..., 3] = np.where(keep, 255, 0)
    if outline:
        out = add_outline(out)
    return out

def add_outline(rgba, strength=.75):
    """Darken the outermost opaque pixels on the bottom/right (selective outline), softer on top/left."""
    a = rgba[..., 3] > 0
    p = np.pad(a, 1)
    out_d, out_r = ~p[2:, 1:-1], ~p[1:-1, 2:]
    out_u, out_l = ~p[:-2, 1:-1], ~p[1:-1, :-2]
    out = rgba.copy()
    hard = a & (out_d | out_r)
    soft = a & (out_u | out_l) & ~hard
    c = out[..., :3].astype(float)
    c[hard] = c[hard] * (1 - strength) + OUTLINE * strength
    c[soft] = c[soft] * (1 - strength * .5) + OUTLINE * strength * .5
    out[..., :3] = snap(np.clip(c, 0, 255))
    return out

# ---------------------------------------------------------------- output
def place(obj, W, H, dx=0, dy=0):
    """Put an RGBA object on a W×H transparent canvas, bottom-centre anchored."""
    out = np.zeros((H, W, 4), np.uint8)
    oh, ow = obj.shape[:2]
    if ow > W or oh > H:
        obj = obj[max(0, oh - H):, max(0, (ow - W) // 2):max(0, (ow - W) // 2) + W]; oh, ow = obj.shape[:2]
    x0 = (W - ow) // 2 + dx; y0 = H - oh + dy
    out[y0:y0 + oh, x0:x0 + ow] = obj
    return out

def strip(frames, W, H):
    """Frames side by side, each bottom-centred in a W×H cell."""
    return np.concatenate([place(f, W, H) if f.shape[:2] != (H, W) else f for f in frames], axis=1)

def save(rgba, rel):
    p = os.path.join(ASSETS, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    Image.fromarray(rgba, "RGBA").save(p)
    return p

def save_to(rgba, folder, rel):
    p = os.path.join(folder, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    Image.fromarray(rgba, "RGBA").save(p)
    return p

def board(items, path, scale=4, bg=(98, 140, 60)):
    """Preview: RGBA arrays laid out on a grass-coloured board, scaled up."""
    pad = 4
    W = sum(i.shape[1] + pad for i in items) + pad
    H = max(i.shape[0] for i in items) + 2 * pad
    im = Image.new("RGBA", (W, H), bg + (255,))
    x = pad
    for i in items:
        im.alpha_composite(Image.fromarray(i, "RGBA"), (x, H - pad - i.shape[0])); x += i.shape[1] + pad
    im.resize((W * scale, H * scale), Image.NEAREST).save(path)
