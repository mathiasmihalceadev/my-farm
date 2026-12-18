"""My Farm - detailed style pass (palette: Toamna la tara).
RGBA sprites built from height fields + 5-tone ramps, selective outlines, cast shadows."""
import math, random
import numpy as np
from PIL import Image
from scipy import ndimage

W, H = 320, 192
LIGHT = np.array([-0.55, -0.65, 0.52]); LIGHT /= np.linalg.norm(LIGHT)

def hx(c):
    return np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], dtype=float)

R = {k: [hx(c) for c in v] for k, v in {
    "grass": ["#34481c", "#4b6524", "#64802e", "#82993a", "#a9b44c", "#c9c868"],
    "soil":  ["#3c2212", "#55321a", "#714524", "#8f5b30", "#ad7642", "#c89058"],
    "wet":   ["#2a170c", "#3b2213", "#4e2e19", "#633c22", "#7a4e2e", "#8f6040"],
    "path":  ["#6a4a2c", "#86603a", "#a07848", "#b89058", "#cca86c", "#dcc084"],
    "wood":  ["#2e1c10", "#4a2e1a", "#684226", "#8a5a34", "#ab7646", "#c8955c"],
    "leaf":  ["#2c3c18", "#435a20", "#65792a", "#93912e", "#c0a23a", "#e0c25a"],
    "leafo": ["#4a2a14", "#76401c", "#a85a24", "#cc7a2e", "#e09a40", "#f0bc60"],
    "stone": ["#3c3632", "#58504a", "#766c62", "#988b7e", "#b9ab9a", "#d6cab8"],
    "water": ["#173c48", "#215060", "#2e6774", "#418088", "#609ea0", "#8cc0b8"],
    "roof":  ["#2a1a12", "#3e271a", "#583824", "#744c30", "#90623e", "#aa7a4e"],
    "plaster": ["#8c8270", "#ada28c", "#c9bfa6", "#e0d8c2", "#efe9d8", "#faf6ea"],
    "blue":  ["#1e3046", "#2c4866", "#3c6288", "#5480a8", "#76a0c4", "#a0c2dc"],
    "straw": ["#5a4018", "#7e5c24", "#a07a30", "#c49c44", "#dcbc60", "#eed688"],
    "red":   ["#4a120e", "#721c16", "#9a2a1e", "#c03a28", "#dc5a3c", "#f08a60"],
    "pump":  ["#5a2a0e", "#8a4214", "#b85e1c", "#d87a26", "#eca040", "#f6c66c"],
    "pink":  ["#5a1e2a", "#86303e", "#b04a58", "#d06a78", "#e8949e", "#f6c0c4"],
    "canvas": ["#7a6a50", "#9c8a6a", "#bca988", "#d6c6a4", "#e8dcc0", "#f6eedc"],
}.items()}
OUT = hx("#20150d")
SHADOW_TINT = np.array([0.56, 0.58, 0.74])

def rc(ramp, i):
    i = int(max(0, min(len(R[ramp]) - 1, i)))
    return R[ramp][i]

BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16.0

def quant(v, x, y, n=6, lo=0, band=0.6):
    """v in [0,1] -> ramp index; ordered dither only in a narrow zone around band edges."""
    f = v * (n - 1 - lo) + lo
    base = math.floor(f)
    frac = f - base
    thr = .5 + (BAYER[y % 4, x % 4] - .5) * band
    return int(min(n - 1, base + (1 if frac > thr else 0)))

def value_noise(w, h, cell, seed):
    rng = np.random.default_rng(seed)
    gw, gh = w // cell + 3, h // cell + 3
    g = rng.random((gh, gw))
    z = ndimage.zoom(g, cell, order=3)
    return np.clip(z[:h, :w], 0, 1)

class Sprite:
    def __init__(self, w, h):
        self.c = np.zeros((h, w, 3)); self.a = np.zeros((h, w), dtype=bool)
        self.w, self.h = w, h
    def put(self, x, y, col):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.c[y, x] = col; self.a[y, x] = True
    def outline(self, strength=1.0):
        """selective outline: dark on bottom/right edges, softer on top/left."""
        a = self.a
        pad = np.pad(a, 1)
        out_r = ~pad[1:-1, 2:]; out_l = ~pad[1:-1, :-2]; out_d = ~pad[2:, 1:-1]; out_u = ~pad[:-2, 1:-1]
        edge = a & (out_r | out_l | out_d | out_u)
        hard = a & (out_r | out_d)
        for y, x in zip(*np.nonzero(edge)):
            if hard[y, x]:
                self.c[y, x] = OUT * .85 + self.c[y, x] * .15
            else:
                self.c[y, x] = self.c[y, x] * .55 + OUT * .45 * strength + self.c[y, x] * .45 * (1 - strength)
        return self

def height_caps(w, h, caps, flat=1.0):
    """caps: (cx, cy, r). Height field = max of sphere caps."""
    yy, xx = np.mgrid[0:h, 0:w] + .5
    hf = np.full((h, w), -1.0)
    for cx, cy, r in caps:
        d2 = (xx - cx) ** 2 + (yy - cy) ** 2
        cap = np.where(d2 <= r * r, np.sqrt(np.maximum(r * r - d2, 0)) * flat, -1)
        hf = np.maximum(hf, cap)
    return hf

def shade_field(hf, ramp, sprite, ox=0, oy=0, ao=0.35, bias=0.0, seed=0, texture=0.05, mask_extra=None):
    rng = np.random.default_rng(seed)
    m = hf >= 0
    gy, gx = np.gradient(np.where(m, hf, 0))
    n = np.dstack([-gx, -gy, np.ones_like(hf)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    lam = np.clip((n @ LIGHT), 0, 1)
    hmax = hf.max() if hf.max() > 0 else 1
    occl = 1 - ao * (1 - np.clip(hf / hmax, 0, 1)) ** 1.5
    h, w = hf.shape
    for y in range(h):
        for x in range(w):
            if not m[y, x]: continue
            v = lam[y, x] * occl[y, x] + bias + rng.uniform(-texture, texture)
            v = np.clip((v - .15) / .8, 0, 1)
            sprite.put(ox + x, oy + y, rc(ramp, quant(v, x + ox, y + oy)))
    return m

# ---------------------------------------------------------------- ground
def ground(seed=3):
    img = np.zeros((H, W, 3))
    rng = random.Random(seed)
    n = .55 * value_noise(W, H, 40, seed) + .3 * value_noise(W, H, 12, seed + 1) + .15 * value_noise(W, H, 4, seed + 2)
    n = (n - n.min()) / (n.max() - n.min())
    for y in range(H):
        for x in range(W):
            img[y, x] = rc("grass", quant(.28 + .44 * n[y, x], x, y, lo=0, band=.3))
    return img, n

def grass_detail(img, n, rng, block):
    """blades, clover, pebbles, wild flowers (poppies, chamomile, cornflowers)."""
    def ok(x, y): return 0 <= x < W and 0 <= y < H and not block[y, x]
    for _ in range(2600):
        x, y = rng.randrange(W), rng.randrange(2, H)
        if not ok(x, y): continue
        base = quant(.25 + .5 * n[y, x], x, y)
        L = rng.choice((2, 2, 3))
        lean = rng.choice((0, 0, 0, -1, 1))
        for k in range(L):
            xx, yy = x + (lean if k == L - 1 else 0), y - k
            if ok(xx, yy):
                img[yy, xx] = rc("grass", base - 1 + (2 if k == L - 1 else 0) + (1 if k == 1 and L == 3 else 0))
    for _ in range(90):  # clover clusters
        x, y = rng.randrange(W), rng.randrange(H)
        for dx, dy in ((0, 0), (1, 0), (0, 1), (-1, 0), (1, 1)):
            if ok(x + dx, y + dy) and rng.random() < .8:
                img[y + dy, x + dx] = rc("grass", 4 if dy == 0 else 3)
    for _ in range(70):  # pebbles
        x, y = rng.randrange(W - 2), rng.randrange(H - 2)
        if ok(x, y) and ok(x + 1, y) and ok(x, y + 1):
            img[y, x] = rc("stone", 4); img[y, x + 1] = rc("stone", 3); img[y + 1, x] = rc("stone", 1); img[y + 1, x + 1] = rc("grass", 0)
    flowers = [(hx("#c8302a"), hx("#7a1a14")), (hx("#f2eee2"), hx("#e0b040")), (hx("#5a7cc8"), hx("#2e4a8a"))]
    for _ in range(34):
        cx, cy = rng.randrange(W), rng.randrange(H)
        col, mid = rng.choice(flowers)
        for _ in range(rng.randrange(3, 8)):
            x, y = cx + rng.randrange(-6, 7), cy + rng.randrange(-4, 5)
            if ok(x, y) and ok(x, y + 1) and ok(x + 1, y):
                img[y + 1, x] = rc("grass", 1)
                img[y, x] = col
                if rng.random() < .5: img[y, x + 1] = mid

def draw_path(img, pts, rng, width=5):
    """dirt path along a polyline with ragged edges."""
    yy, xx = np.mgrid[0:H, 0:W]
    d = np.full((H, W), 1e9)
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        vx, vy = x1 - x0, y1 - y0
        t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / (vx * vx + vy * vy), 0, 1)
        d = np.minimum(d, np.hypot(xx - (x0 + t * vx), yy - (y0 + t * vy)))
    jitter = value_noise(W, H, 5, 9) * 2.4
    mask = d < width + jitter - 1.2
    dist_in = ndimage.distance_transform_edt(mask)
    for y, x in zip(*np.nonzero(mask)):
        e = dist_in[y, x]
        i = 2 if e < 1.5 else (3 if e < 3 else 4)
        if (x + 2 * y) % 7 == 0: i -= 1
        img[y, x] = rc("path", i)
    for _ in range(80):  # path pebbles
        y, x = rng.choice(list(zip(*np.nonzero(mask))))
        img[y, x] = rc("stone", 4)
        if x + 1 < W and mask[y, x + 1]: img[y, x + 1] = rc("path", 1)
    # grass tufts invading the edges
    edge = mask & ~ndimage.binary_erosion(mask)
    for y, x in zip(*np.nonzero(edge)):
        if rng.random() < .35 and y > 1:
            img[y, x] = rc("grass", 2); img[y - 1, x] = rc("grass", 3)
    return mask

def draw_field(img, plot, rng):
    mask = np.zeros((H, W), bool)
    for (tx, ty, wet) in plot:
        ramp = "wet" if wet else "soil"
        for j in range(16):
            for i in range(16):
                x, y = tx * 16 + i, ty * 16 + j
                r = j % 4
                idx = {0: 4, 1: 3, 2: 3, 3: 1}[r]
                if r == 0 and (i * 7 + ty * 3 + j) % 9 == 0: idx = 3
                if r == 3 and (i + j * 5) % 11 == 0: idx = 2
                img[y, x] = rc(ramp, idx)
                mask[y, x] = True
        for _ in range(7):  # clods
            x, y = tx * 16 + rng.randrange(1, 14), ty * 16 + rng.randrange(0, 14)
            img[y, x] = rc(ramp, 5 if not wet else 4); img[y, x + 1] = rc(ramp, 3); img[y + 1, x] = rc(ramp, 2); img[y + 1, x + 1] = rc(ramp, 1)
        if wet:
            for _ in range(5):
                x, y = tx * 16 + rng.randrange(2, 14), ty * 16 + rng.randrange(0, 15, 4)
                img[y, x] = rc("water", 3)
    # raised border: dark lip on bottom/right, grass overhang on top/left
    er = ndimage.binary_erosion(mask)
    edge = mask & ~er
    for y, x in zip(*np.nonzero(edge)):
        below = y + 1 >= H or not mask[y + 1, x]
        right = x + 1 >= W or not mask[y, x + 1]
        img[y, x] = rc("soil", 0) if (below or right) else rc("soil", 2)
    for y, x in zip(*np.nonzero(edge)):
        if (y == 0 or not mask[y - 1, x]) and rng.random() < .55:
            img[y, x] = rc("grass", 2)
            if y + 1 < H and rng.random() < .4: img[y + 1, x] = rc("grass", 1)
        if (x == 0 or not mask[y, x - 1]) and rng.random() < .45:
            img[y, x] = rc("grass", 2)
    return mask

def draw_lake(img, cx, cy, rx, ry, rng):
    yy, xx = np.mgrid[0:H, 0:W] + .5
    wob = 1 + .07 * np.sin(xx * .19) + .05 * np.cos(yy * .31 + 1)
    water = ((xx - cx) / (rx * wob)) ** 2 + ((yy - cy) / ry) ** 2 <= 1
    depth = ndimage.distance_transform_edt(water)
    land_above = np.zeros_like(water)
    for k in range(1, 5):
        land_above |= np.roll(~water, k, axis=0)
    for y, x in zip(*np.nonzero(water)):
        d = depth[y, x]
        v = 1 - min(1, d / 16)
        i = quant(.15 + .55 * v, x, y, band=.35)
        if land_above[y, x] and d < 6: i = max(0, i - 2)
        img[y, x] = rc("water", i)
    for _ in range(70):  # ripples
        x, y = rng.randrange(W), rng.randrange(H)
        if water[y, x] and depth[y, x] > 4 and not land_above[y, x]:
            L = rng.randrange(3, 7)
            for i in range(L):
                if x + i < W and water[y, x + i]:
                    img[y, x + i] = rc("water", 4 if i in (0, L - 1) else 5)
    # shoreline: thin bright foam line + mud ring + pebbles
    shore_in = water & ~ndimage.binary_erosion(water)
    for y, x in zip(*np.nonzero(shore_in)):
        if not land_above[y, x]: img[y, x] = rc("water", 5)
    ring = ndimage.binary_dilation(water, iterations=2) & ~water
    for y, x in zip(*np.nonzero(ring)):
        img[y, x] = rc("soil", 1 if ndimage.binary_dilation(water)[y, x] else 2)
    pebbles = []
    pts = list(zip(*np.nonzero(ring)))
    rng.shuffle(pts)
    for y, x in pts[:60]:
        pebbles.append((int(x), int(y)))
    return water, ring, pebbles

# ---------------------------------------------------------------- sprites
def pebble_sprite(seed):
    r = random.Random(seed)
    s = Sprite(6, 5)
    hf = height_caps(6, 5, [(3, 2.6, 2.4 + r.random() * .5)], flat=.8)
    shade_field(hf, "stone", s, ao=.2, seed=seed, texture=.05)
    return s.outline(.6)

def rock_sprite(seed, big=False):
    r = random.Random(seed)
    w, h = (22, 18) if big else (16, 13)
    caps = [(w * .5, h * .58, h * .46), (w * .32, h * .64, h * .36), (w * .68, h * .62, h * .38)]
    s = Sprite(w, h)
    hf = height_caps(w, h, caps, flat=.7)
    shade_field(hf, "stone", s, ao=.3, seed=seed, texture=.07)
    # crack + moss on top-facing parts
    cx = int(w * .55)
    for k in range(4):
        y = int(h * .35) + k; x = cx + (k % 2)
        if s.a[y, x]: s.c[y, x] = rc("stone", 1)
    for y in range(h):
        for x in range(w):
            if s.a[y, x] and y < h * .42 and r.random() < .25 and hf[y, x] > hf.max() * .6:
                s.c[y, x] = rc("grass", r.choice((2, 3, 4)))
    return s.outline()

def tree_sprite(seed, apples=False):
    r = random.Random(seed)
    w, h = 52, 66
    s = Sprite(w, h)
    # trunk
    for y in range(36, 62):
        half = 4 + max(0, (y - 54)) * .7
        for x in range(int(26 - half), int(26 + half) + 1):
            t = (x - (26 - half)) / (2 * half)
            i = 4 if t < .25 else (3 if t < .5 else (2 if t < .8 else 1))
            if (x * 3 + y // 2) % 5 == 0 and .2 < t < .9: i -= 1
            s.put(x, y, rc("wood", i))
    # branches peeking out
    for (x0, y0, x1, y1) in ((26, 40, 16, 30), (26, 38, 36, 28)):
        for k in range(14):
            t = k / 13
            s.put(int(x0 + (x1 - x0) * t), int(y0 + (y1 - y0) * t), rc("wood", 2))
            s.put(int(x0 + (x1 - x0) * t), int(y0 + (y1 - y0) * t) + 1, rc("wood", 1))
    # foliage: many clusters
    caps = []
    for _ in range(46):
        a = r.uniform(0, 2 * math.pi); d = r.random() ** .6
        cx = 26 + math.cos(a) * d * 18; cy = 22 + math.sin(a) * d * 15
        caps.append((cx, cy, r.uniform(4.5, 7.5)))
    hf = height_caps(w, 44, caps)
    fol = Sprite(w, 44)
    yy = np.arange(44)[:, None]
    shade_field(hf, "leaf", fol, ao=.55, seed=seed, texture=.06)
    # autumn: warm leaves on lit upper parts, darker underside
    for y in range(44):
        for x in range(w):
            if not fol.a[y, x]: continue
            if y > 32 and r.random() < .5:
                fol.c[y, x] = fol.c[y, x] * .82
            if r.random() < .09 and y < 34:
                fol.c[y, x] = rc("leafo", r.choice((2, 3, 4)))
    # leaf speckles (2px diagonals)
    for _ in range(160):
        x, y = r.randrange(w - 1), r.randrange(43)
        if fol.a[y, x] and fol.a[y + 1, x + 1]:
            fol.c[y, x] = np.minimum(255, fol.c[y, x] * 1.18); fol.c[y + 1, x + 1] = fol.c[y + 1, x + 1] * .8
    # gaps showing darkness
    for _ in range(9):
        x, y = r.randrange(10, 42), r.randrange(14, 36)
        for dx, dy in ((0, 0), (1, 0), (0, 1)):
            if fol.a[y + dy, x + dx]: fol.c[y + dy, x + dx] = rc("leaf", 0)
    if apples:
        for _ in range(16):
            x, y = r.randrange(6, 46), r.randrange(6, 38)
            if fol.a[y, x] and fol.a[y + 1, x + 1] and hf[y, x] > 2:
                fol.c[y, x] = rc("red", 4); fol.c[y, x + 1] = rc("red", 3)
                fol.c[y + 1, x] = rc("red", 2); fol.c[y + 1, x + 1] = rc("red", 1)
                if r.random() < .6: fol.c[y, x] = rc("red", 5)
    fol.outline()
    for y in range(44):
        for x in range(w):
            if fol.a[y, x]:
                s.c[y, x] = fol.c[y, x]; s.a[y, x] = True
    # root flare outline
    s.outline()
    return s

def wattle_fence(kind="mid"):
    """gard de nuiele: woven twigs between stakes."""
    w, h = 16, 22
    s = Sprite(w, h)
    x0, x1 = {"start": (3, 16), "mid": (0, 16), "end": (0, 5)}[kind]
    for row in range(5):
        y = 7 + row * 3
        for x in range(x0, x1):
            behind = (x // 4 + row) % 2 == 0
            wave = 1 if (x % 8) in (2, 3, 4, 5) and row % 2 == 0 else 0
            yy = y + (wave if not behind else 0)
            s.put(x, yy, rc("wood", 4 if not behind else 3))
            s.put(x, yy + 1, rc("wood", 3 if not behind else 2))
            s.put(x, yy + 2, rc("wood", 1))
            if behind and x % 4 == 0:
                s.put(x, yy, rc("wood", 1)); s.put(x, yy + 1, rc("wood", 0))
    # twig ends sticking out on top
    for x in range(x0, x1, 3):
        s.put(x, 6, rc("wood", 3)); s.put(x + 1, 5, rc("wood", 4))
    # stake
    for y in range(2, 22):
        s.put(2, y, rc("wood", 4)); s.put(3, y, rc("wood", 3)); s.put(4, y, rc("wood", 2))
    s.put(3, 1, rc("wood", 3)); s.put(3, 0, rc("wood", 4))
    return s.outline(.8)

def haystack():
    w, h = 30, 34
    s = Sprite(w, h)
    yy, xx = np.mgrid[0:h, 0:w] + .5
    hf = np.full((h, w), -1.0)
    for y in range(h):
        for x in range(w):
            t = (y - 4) / (h - 6)
            if t < 0: continue
            half = 4 + 11 * math.sin(min(1, t * 1.15) * math.pi / 2)
            dx = abs(x + .5 - 15)
            if dx <= half and y < h - 2:
                hf[y, x] = math.sqrt(max(0, half * half - dx * dx)) + (h - y) * .25
    shade_field(hf, "straw", s, ao=.35, seed=4, texture=.06)
    r = random.Random(4)
    for _ in range(140):  # straw strokes
        x, y = r.randrange(w), r.randrange(h - 1)
        if s.a[y, x] and s.a[y + 1, x]:
            s.c[y, x] = np.minimum(255, s.c[y, x] * 1.15); s.c[y + 1, x] = s.c[y + 1, x] * .85
    for y in range(0, 8):  # pole
        s.put(15, y, rc("wood", 3)); s.put(16, y, rc("wood", 1))
    s.outline()
    return s

def cart_sprite():
    w, h = 60, 54
    s = Sprite(w, h)
    def wheel(cx, cy, r0):
        for y in range(int(cy - r0 - 1), int(cy + r0 + 2)):
            for x in range(int(cx - r0 - 1), int(cx + r0 + 2)):
                d = math.hypot(x + .5 - cx, y + .5 - cy)
                if d <= r0:
                    if d > r0 - 1.3: c = rc("stone", 1)          # iron rim
                    elif d > r0 - 2.6: c = rc("wood", 3 if (y < cy) else 2)
                    elif d < 1.8: c = rc("wood", 1)
                    else:
                        ang = math.atan2(y + .5 - cy, x + .5 - cx)
                        if abs(math.sin(ang * 5)) < .28: c = rc("wood", 3 if y < cy else 2)
                        else: continue
                    s.put(x, y, c)
    wheel(15, 44, 9); wheel(45, 44, 9)
    # body: planks
    for y in range(28, 42):
        for x in range(3, 57):
            row = (y - 28) // 4
            i = 3 if (y - 28) % 4 == 0 else (2 if (y - 28) % 4 < 3 else 1)
            if (x + row * 9) % 18 == 0: i = 1
            s.put(x, y, rc("wood", i))
    # produce: pumpkins, apples, wheat sheaf
    def blob(cx, cy, rx, ry, ramp):
        hf = height_caps(int(rx * 2 + 2), int(ry * 2 + 2), [(rx + 1, ry + 1, max(rx, ry))])
        hf[:, :] = np.where(((np.mgrid[0:hf.shape[0], 0:hf.shape[1]][1] + .5 - rx - 1) / rx) ** 2 +
                            ((np.mgrid[0:hf.shape[0], 0:hf.shape[1]][0] + .5 - ry - 1) / ry) ** 2 <= 1, hf, -1)
        b = Sprite(hf.shape[1], hf.shape[0]); shade_field(hf, ramp, b, ao=.3, seed=int(cx), texture=.05); b.outline(.7)
        for y in range(b.h):
            for x in range(b.w):
                if b.a[y, x]: s.put(int(cx - rx - 1 + x), int(cy - ry - 1 + y), b.c[y, x])
    blob(14, 25, 6, 4.5, "pump"); s.put(14, 20, rc("leaf", 1)); s.put(14, 19, rc("leaf", 2))
    for (ax, ay) in ((24, 26), (28, 25), (26, 23), (31, 26)):
        blob(ax, ay, 2.5, 2.5, "red")
    blob(46, 25, 5, 4, "pump"); s.put(46, 21, rc("leaf", 1))
    for x in range(36, 41):  # wheat sheaf
        for y in range(14, 28):
            if y < 19 and (x + y) % 2 == 0: s.put(x, y, rc("straw", 4))
            elif y >= 19: s.put(x, y, rc("straw", 3 if x < 39 else 2))
        s.put(x, 22, rc("red", 2))
    # posts
    for y in range(8, 30):
        for x, i in ((5, 3), (6, 2), (53, 3), (54, 2)):
            s.put(x, y, rc("wood", i))
    # awning: woven canvas with red stripes (pattern of small diamonds)
    for y in range(0, 12):
        for x in range(0, 60):
            stripe = (x // 6) % 2 == 0
            i = 4 if y < 2 else (3 if y < 9 else 2)
            c = rc("red", i - 1) if stripe else rc("canvas", i)
            if not stripe and y in (5, 6) and (x % 6) in (2, 3): c = rc("red", 3)
            s.put(x, y, c)
    for x in range(60):
        if x % 6 in (1, 2, 3, 4):
            stripe = (x // 6) % 2 == 0
            s.put(x, 12, rc("red", 2) if stripe else rc("canvas", 2))
            if x % 6 in (2, 3): s.put(x, 13, rc("red", 1) if stripe else rc("canvas", 1))
    # shadow under awning on the produce/posts
    for y in range(14, 18):
        for x in range(3, 57):
            if s.a[y, x]: s.c[y, x] *= .78
    return s.outline()

GLASS = []
def house_sprite():
    w, h = 92, 84
    s = Sprite(w, h)
    r = random.Random(12)
    # chimney
    for y in range(0, 20):
        for x in range(64, 73):
            i = 4 if x < 67 else (3 if x < 70 else 2)
            if y < 3: i = 1 if y == 2 else 4
            s.put(x, y, rc("plaster", i))
    # roof (wooden shingles): front trapezoid + side hips
    roof_top, roof_bot = 6, 44
    for y in range(roof_top, roof_bot):
        t = (y - roof_top) / (roof_bot - roof_top)
        xl, xr = 24 - 21 * t, 68 + 21 * t       # outer hip edges
        fl, fr = 24 + 0 * t, 68                 # front face edges (vertical ridge ends)
        fl, fr = 24 - 2 * t, 68 + 2 * t
        for x in range(int(xl), int(xr) + 1):
            row = (y - roof_top) // 3
            k = (x + (row % 2) * 2) % 4
            side = "L" if x < fl else ("R" if x > fr else "F")
            base = {"L": 4, "F": 3, "R": 1}[side]
            jitter = ((x // 4) * 7 + row * 13) % 5
            i = base + (1 if jitter == 0 else 0) - (1 if jitter == 4 else 0)
            if (y - roof_top) % 3 == 2: i -= 2            # shingle shadow line
            elif (y - roof_top) % 3 == 0 and side != "R": i += 1
            if k == 0 and (y - roof_top) % 3 != 2: i -= 1  # shingle gaps
            s.put(x, y, rc("roof", i))
        # hip ridges
        s.put(int(fr), y, rc("roof", 0))
    for x in range(24, 69):
        s.put(x, roof_top, rc("roof", 5)); s.put(x, roof_top + 1, rc("roof", 4))
    # eave board + shadow
    for x in range(2, 91):
        s.put(x, 44, rc("wood", 1)); s.put(x, 45, rc("wood", 0))
    # walls (white-washed) with blue plinth band
    for y in range(46, 76):
        for x in range(8, 85):
            i = 4
            if y < 50: i = 2 if y < 48 else 3           # eave shadow
            if r.random() < .06: i -= 1
            if x > 80: i -= 1
            c = rc("plaster", i)
            if 70 <= y < 73: c = rc("blue", 3 if y == 70 else 2)
            if y >= 73: c = rc("stone", 3 if (x + y * 2) % 6 else 2)
            s.put(x, y, c)
    # porch floor (prispa)
    for y in range(76, 81):
        for x in range(4, 89):
            i = 4 if y == 76 else (3 if y < 79 else 1)
            if (x + 3) % 9 == 0 and y > 76: i = 1
            s.put(x, y, rc("wood", i))
    for x in range(4, 89):
        s.put(x, 81, rc("wood", 0))
    # door (diagonal planks, blue frame)
    for y in range(52, 76):
        for x in range(40, 53):
            if x in (40, 52) or y == 52: c = rc("blue", 1)
            else:
                i = 3 if (x + y) % 5 else 1
                if x == 46: i = 1
                c = rc("wood", i)
            s.put(x, y, c)
    s.put(49, 64, rc("stone", 4)); s.put(49, 65, rc("stone", 1))
    # windows: blue frames, glass with reflection, red geraniums (muscate)
    for wx in (16, 62):
        for y in range(54, 66):
            for x in range(wx, wx + 14):
                if x in (wx, wx + 13) or y in (54, 65): c = rc("blue", 1)
                elif x in (wx + 1, wx + 12) or y in (55, 64) or x in (wx + 6, wx + 7) or y == 59: c = rc("blue", 3)
                else:
                    diag = (x - wx) - (y - 55)
                    c = rc("water", 5) if diag in (2, 3, 8) else rc("water", 2 if y < 60 else 1)
                    GLASS.append((x, y, diag in (2, 3, 8)))
                s.put(x, y, c)
        for x in range(wx - 1, wx + 15):  # flower box
            for y in (66, 67, 68):
                s.put(x, y, rc("wood", 3 if y == 66 else (2 if y == 67 else 1)))
        for x in range(wx, wx + 14):
            if x % 2 == 0: s.put(x, 65, rc("leaf", 2)); s.put(x, 64, rc("leaf", 3))
            if x % 3 == 0: s.put(x, 63, rc("red", 4)); s.put(x + 1, 63, rc("red", 3)); s.put(x, 62, rc("red", 5))
    # carved porch posts
    for px in (6, 28, 62, 84):
        for y in range(44, 77):
            for dx, i in ((0, 4), (1, 3), (2, 2)):
                ii = i
                if y in (52, 53, 66, 67): ii += 1 if dx == 0 else 0
                if y % 6 == 0: ii -= 1
                s.put(px + dx, y, rc("wood", ii))
        for dx in range(-1, 4):
            s.put(px + dx, 46, rc("wood", 2)); s.put(px + dx, 76, rc("wood", 1))
    # bench (lavita) on the porch
    for x in range(30, 38):
        s.put(x, 70, rc("wood", 4)); s.put(x, 71, rc("wood", 2))
    for y in (72, 73, 74, 75):
        s.put(31, y, rc("wood", 1)); s.put(36, y, rc("wood", 1))
    return s.outline()

def smoke_sprite():
    s = Sprite(14, 18)
    for (cx, cy, rr, i) in ((7, 15, 3, 4), (9, 10, 3.5, 5), (6, 5, 2.8, 5), (9, 1.5, 2, 5)):
        for y in range(18):
            for x in range(14):
                if math.hypot(x + .5 - cx, y + .5 - cy) <= rr and (x + y) % 2 == 0 or math.hypot(x + .5 - cx, y + .5 - cy) <= rr * .6:
                    s.put(x, y, rc("plaster", i))
    return s

def reeds(seed):
    r = random.Random(seed)
    s = Sprite(12, 18)
    for k in range(5):
        x = 2 + k * 2 + r.choice((0, 1))
        top = r.randrange(1, 8)
        for y in range(top, 18):
            s.put(x, y, rc("grass", 3 if y < 10 else 2))
            if k % 2: s.put(x + 1, y, rc("grass", 1))
        if r.random() < .6:
            for y in range(top, top + 4):
                s.put(x, y, rc("wood", 2)); s.put(x + 1, y, rc("wood", 1))
    return s

def lily(seed, flower=False):
    s = Sprite(9, 6)
    for y in range(6):
        for x in range(9):
            d = ((x + .5 - 4.5) / 4.3) ** 2 + ((y + .5 - 3) / 2.8) ** 2
            if d <= 1 and not (x > 4 and abs(y - 3) < 1):
                s.put(x, y, rc("grass", 4 if (x + y) < 6 else 3))
    if flower:
        s.put(3, 1, hx("#f6f2e6")); s.put(4, 1, hx("#f6f2e6")); s.put(4, 0, hx("#ffffff")); s.put(3, 2, hx("#e0b040"))
    return s.outline(.7)

# crops -----------------------------------------------------------------
def leafy(caps, ramp="leaf", w=16, h=16, seed=0):
    s = Sprite(w, h)
    hf = height_caps(w, h, caps)
    shade_field(hf, ramp, s, ao=.45, seed=seed, texture=.09)
    return s

def crop_radish():
    s = Sprite(16, 16)
    # leaves: 4 elongated leaves with midrib
    for (ang, L) in ((-2.2, 7), (-1.2, 8), (-.4, 7), (-1.7, 6)):
        for k in range(L):
            x = 8 + math.cos(ang) * k; y = 9 + math.sin(ang) * k
            for off in (-1, 0, 1):
                xx = int(x + off * math.sin(ang)); yy = int(y - off * math.cos(ang))
                s.put(xx, yy, rc("leaf", 3 if off < 0 else (2 if off == 0 else 1)))
            s.put(int(x), int(y), rc("leaf", 1 if k < 2 else 2))
    for y in range(9, 14):  # pink root shoulder
        half = 3 - abs(y - 10.5) * .9
        for x in range(int(8 - half), int(8 + half) + 1):
            s.put(x, y, rc("pink", 4 if x < 8 else (3 if x < 9 else 2)))
    s.put(7, 10, rc("pink", 5))
    return s.outline()

def crop_tomato():
    s = leafy([(8, 6, 4.5), (5, 10, 4), (11, 10, 4), (8, 12, 4)], seed=2)
    for y in range(0, 16):  # stake
        s.put(8, y, rc("wood", 4) if y < 12 else rc("wood", 2)); s.put(9, y, rc("wood", 2))
    s.put(7, 5, rc("canvas", 4)); s.put(10, 9, rc("canvas", 4))  # ties
    for (x, y) in ((4, 8), (11, 7), (6, 12), (12, 11), (9, 13)):
        s.put(x, y, rc("red", 4)); s.put(x + 1, y, rc("red", 3)); s.put(x, y + 1, rc("red", 2)); s.put(x + 1, y + 1, rc("red", 1))
        s.put(x, y, rc("red", 5))
    return s.outline()

def crop_wheat():
    s = Sprite(16, 16)
    r = random.Random(3)
    for k, x in enumerate((3, 5, 7, 9, 11, 13)):
        top = 1 + (k % 3)
        for y in range(top + 4, 16):
            s.put(x, y, rc("straw", 3 if y < 11 else 2))
        for y in range(top, top + 5):  # grain head
            s.put(x, y, rc("straw", 5 if (y - top) % 2 == 0 else 4))
            s.put(x + 1, y, rc("straw", 3 if (y - top) % 2 == 0 else 2))
        s.put(x, top - 1, rc("straw", 4))
    for x in range(4, 14):
        s.put(x, 14, rc("leaf", 2)); s.put(x, 15, rc("leaf", 1))
    return s

def crop_potato():
    s = leafy([(5, 9, 4), (11, 9, 4), (8, 6, 4.5), (8, 11, 4.5)], seed=5)
    for (x, y) in ((5, 5), (10, 4), (12, 8)):
        s.put(x, y, hx("#f2eee2")); s.put(x + 1, y, hx("#f2eee2")); s.put(x, y + 1, hx("#e0b040"))
    return s.outline()

def crop_seedling():
    s = Sprite(16, 16)
    for y in range(9, 14): s.put(8, y, rc("leaf", 2))
    for (x, y, i) in ((6, 9, 3), (7, 8, 4), (5, 8, 3), (9, 8, 3), (10, 7, 4), (11, 8, 3), (9, 9, 2), (7, 10, 2)):
        s.put(x, y, rc("leaf", i))
    return s

def weed():
    s = leafy([(5, 11, 3.5), (11, 11, 3.5), (8, 9, 4)], seed=8)
    for (x, y) in ((4, 6), (12, 6), (8, 4)):
        for k in range(4): s.put(x, y + k, rc("leaf", 2))
    return s.outline()

def tall_grass(seed):
    r = random.Random(seed)
    s = Sprite(16, 18)
    for k in range(9):
        x = 2 + k + r.choice((0, 1)); top = r.randrange(1, 8)
        lean = r.choice((-1, 0, 1))
        for y in range(top, 18):
            xx = x + (lean if y < top + 3 else 0)
            s.put(xx, y, rc("grass", 5 if y < top + 2 else (4 if y < 11 else 3)))
    for x in range(16):
        if s.a[17, x]: s.c[17, x] = rc("grass", 1)
    return s

def twig():
    s = Sprite(16, 8)
    for x in range(2, 13):
        y = 4 + (1 if x > 8 else 0)
        s.put(x, y, rc("wood", 4)); s.put(x, y + 1, rc("wood", 2))
    for k in range(3): s.put(9 + k, 3 - k, rc("wood", 3))
    s.put(5, 3, rc("leaf", 3)); s.put(6, 3, rc("leafo", 3))
    return s.outline()

# farmer ----------------------------------------------------------------
FARMER_COLORS = {
    "O": "#20150d", "1": "#8a6a30", "2": "#b08a40", "3": "#d4ad58", "4": "#ecd084", "R": "#a8302a",
    "H": "#2e1c10", "s": "#e3ad80", "S": "#c08660", "l": "#f2c79c", "E": "#20150d", "b": "#e09080",
    "m": "#c27560", "W": "#fbf7ec", "w": "#e6ddc8", "v": "#bfb39c", "r": "#b8382a", "y": "#d09a30",
    "V": "#2e1e12", "u": "#4a3020", "B": "#a8302a", "q": "#8a6a4a", "p": "#6e5038", "P": "#503826",
    "k": "#2a1c12", "K": "#4a3424",
}
FARMER = [
    "......OOOO......",
    "....OO3443OO....",
    "...O23344332O...",
    "..O1223333221O..",
    ".O1RRRRRRRRRR1O.",
    "O12222222222221O",
    ".OO1111111111OO.",
    "...OHHHHHHHHO...",
    "...OHsllllsHO...",
    "...OsEsllsEsO...",
    "...ObsssssSbO...",
    "....OSsmmsSO....",
    "....OOSSSSOO....",
    "..OOWWwrrwWWOO..",
    ".OWWVuwrrwuVWWO.",
    "OWWvVuwywwuVvWWO",
    "OrWvVuwwrwuVvWrO",
    "OsrvVuwwwwuVvrsO",
    "OSOVVuBBBBuVVOSO",
    "..OOVqppppPVOO..",
    "...OqppppppPO...",
    "...OqpppPpppPO..",
    "...OqppPOqppPO..",
    "...OqppPOqppPO..",
    "...OppPPOppPPO..",
    "...OkkKkOkkKkO..",
    "...OkkkkOkkkkO..",
    "...OOOOOOOOOOO..",
]

def farmer_frames():
    base = [list(r) for r in FARMER]
    def lift(rows, side):
        g = [r[:] for r in rows]
        cols = range(3, 9) if side == "L" else range(8, 14)
        for y in range(20, 28):
            for x in cols:
                g[y][x] = rows[y + 1][x] if y + 1 < 28 else "."
        for x in cols:
            if g[27][x] != ".": g[27][x] = "."
        # outline fix at the bottom of lifted leg
        for x in cols:
            if rows[26][x] in "kK": g[26][x] = "O"
        return g
    def bob(rows):
        g = [["."] * 16] + [r[:] for r in rows[:19]] + [r[:] for r in rows[20:]]
        return g
    f0 = base
    f1 = bob(lift(base, "R"))
    f3 = bob(lift(base, "L"))
    return [f0, f1, f0, f3]

def grid_sprite(grid, colors):
    s = Sprite(len(grid[0]), len(grid))
    for y, row in enumerate(grid):
        for x, ch in enumerate(row):
            if ch != ".": s.put(x, y, hx(colors[ch]))
    return s

# ---------------------------------------------------------------- compose
def comp(img, spr, ox, oy):
    for y in range(spr.h):
        for x in range(spr.w):
            if spr.a[y, x]:
                X, Y = ox + x, oy + y
                if 0 <= X < W and 0 <= Y < H:
                    img[Y, X] = spr.c[y, x]

def cast_shadow(img, cx, cy, rx, ry, strength=.62):
    """flat shadow, offset to the lower right (light from top left), dithered edge."""
    for y in range(int(cy - ry - 1), int(cy + ry + 2)):
        for x in range(int(cx - rx - 1), int(cx + rx + 2)):
            if not (0 <= x < W and 0 <= y < H): continue
            d = ((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2
            if d <= .82 or (d <= 1 and (x + y) % 2 == 0):
                img[y, x] = img[y, x] * (1 - strength * (1 - SHADOW_TINT))

def build(seed=21):
    rng = random.Random(seed)
    img, n = ground(seed)
    block = np.zeros((H, W), bool)
    plot = [(x, y, x < 9) for x in range(6, 12) for y in range(5, 9)]
    field = draw_field(img, plot, rng)
    path = draw_path(img, [(50, 86), (54, 96), (66, 104), (84, 108), (96, 110)], rng)
    water, ring, pebbles = draw_lake(img, 282, 172, 74, 46, rng)
    block |= field | path | water | ring
    grass_detail(img, n, rng, block)

    objs = []
    def add(spr, x, y, shadow=None):
        objs.append((y + spr.h, spr, x, y, shadow))

    # crops
    for x in range(6, 9): add(crop_radish(), x * 16, 5 * 16 - 3)
    for x in range(9, 12): add(crop_seedling(), x * 16, 5 * 16 - 3)
    for x in range(6, 12):
        if x != 10: add(crop_tomato(), x * 16, 6 * 16 - 4)
    for x in range(6, 12): add(crop_wheat(), x * 16, 7 * 16 - 4)
    for x in (6, 7, 9): add(crop_potato(), x * 16, 8 * 16 - 4)

    # wattle fence above the field
    add(wattle_fence("start"), 6 * 16 + 4, 3 * 16 + 8)
    for x in range(7, 12): add(wattle_fence("mid"), x * 16 + 4, 3 * 16 + 8)
    add(wattle_fence("end"), 12 * 16 + 4, 3 * 16 + 8)

    add(house_sprite(), 4, 2, (54, 84, 44, 5))
    add(smoke_sprite(), 66, -12)
    add(cart_sprite(), 226, 36, (258, 88, 28, 4))
    add(haystack(), 214, 112, (232, 144, 14, 3))

    add(tree_sprite(5, apples=True), 266, -20, (296, 44, 18, 5))
    add(tree_sprite(9), 0, 110, (30, 174, 18, 5))
    add(tree_sprite(13), 116, -26, (146, 38, 18, 5))

    for (x, y, big) in [(72, 150, False), (96, 20, True), (176, 156, False), (254, 108, False)]:
        add(rock_sprite(x + y, big), x, y, (x + 10, y + (16 if big else 12), 9 if big else 7, 2.5))
    for (x, y) in [(60, 122), (198, 158), (186, 30), (104, 172), (40, 150)]:
        add(weed(), x, y)
    for (x, y, sd) in [(0, 76, 1), (14, 86, 2), (200, 14, 3), (214, 22, 4), (300, 74, 5), (150, 168, 6)]:
        add(tall_grass(sd), x, y)
    add(twig(), 168, 134); add(twig(), 296, 116)
    for (x, y) in pebbles[:22]:
        add(pebble_sprite(x * 31 + y), x - 3, y - 3)
    for (x, y, sd) in [(214, 166, 1), (226, 150, 2), (246, 132, 3)]:
        add(reeds(sd), x, y)

    frames = farmer_frames()
    add(grid_sprite(frames[0], FARMER_COLORS), 196, 94, (206, 121, 6, 2))

    for _, spr, x, y, sh in objs:
        if sh: cast_shadow(img, *sh)
    for _, spr, x, y, sh in sorted(objs, key=lambda o: o[0]):
        comp(img, spr, x, y)
    for (x, y, fl) in ((256, 160, True), (300, 182, False), (296, 146, True), (238, 182, False)):
        comp(img, lily(x, fl), x, y)
    return img

def evening(img, hx0=4, hy0=2):
    out = img * np.array([.96, .66, .58])[None, None, :]
    warm, hot = hx("#f6c25a"), hx("#ffe39a")
    for (x, y, hi) in GLASS:
        X, Y = hx0 + x, hy0 + y
        if 0 <= X < W and 0 <= Y < H: out[Y, X] = hot if hi else warm
    # warm light spilling onto the porch under the windows
    for wx in (16, 62):
        for y in range(68, 82):
            for x in range(wx - 4, wx + 18):
                X, Y = hx0 + x, hy0 + y
                d = abs(x - (wx + 7)) / 11 + (y - 68) / 16
                if d < 1 and 0 <= X < W and 0 <= Y < H and (d < .7 or (X + Y) % 2 == 0):
                    out[Y, X] = np.minimum(255, out[Y, X] * np.array([1.35, 1.2, 1.0]))
    return out

def save(img, path, scale=4):
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    im.resize((im.width * scale, im.height * scale), Image.NEAREST).save(path)

def farmer_gif(path, scale=8):
    frames = []
    for g in farmer_frames():
        spr = grid_sprite(g, FARMER_COLORS)
        bg = np.zeros((32, 24, 3)) + rc("grass", 2)
        for y in range(spr.h):
            for x in range(spr.w):
                if spr.a[y, x]: bg[y + 2, x + 4] = spr.c[y, x]
        frames.append(Image.fromarray(bg.astype(np.uint8)).resize((24 * scale, 32 * scale), Image.NEAREST))
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=160, loop=0)

if __name__ == "__main__":
    import os
    os.makedirs("out2", exist_ok=True)
    img = build()
    save(img, "out2/detaliu_zi.png")
    save(evening(img), "out2/detaliu_seara.png")
    # close-ups
    save(img[0:96, 0:110], "out2/zoom_casa.png", 8)
    save(img[60:150, 150:260], "out2/zoom_camp.png", 8)
    save(img[96:192, 200:320], "out2/zoom_lac.png", 8)
    farmer_gif("out2/fermier_mers.gif")
    print("ok")
