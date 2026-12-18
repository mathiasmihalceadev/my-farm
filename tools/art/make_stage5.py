"""Stage 5 art: title background (512×288) and the "My Farm" logo.

Usage: python3 tools/art/make_stage5.py   (writes into public/assets/ui)
"""
import math, os, random
import numpy as np
from PIL import Image
import art_lib as art2
from art_lib import hx, rc, BAYER
import make_sprites as MA
import make_stage4 as S4

OUT = os.environ.get("ART_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets")
W, H = 512, 288

def lerp(a, b, t):
    return a + (b - a) * t

def sky(img):
    stops = [(0, hx("#3a2a5a")), (.35, hx("#8a4a6a")), (.62, hx("#e0784a")), (.8, hx("#f2b060")), (1, hx("#f8d890"))]
    for y in range(200):
        t = min(1, y / 150)
        for k in range(len(stops) - 1):
            if stops[k][0] <= t <= stops[k + 1][0]:
                u = (t - stops[k][0]) / (stops[k + 1][0] - stops[k][0]); break
        # banded with dithered transitions, as in pixel art
        bands = 10
        f = u * bands
        base = math.floor(f); frac = f - base
        for x in range(W):
            uu = (base + (1 if frac > BAYER[y % 4, x % 4] else 0)) / bands
            img[y, x] = lerp(stops[k][1], stops[k + 1][1], min(1, uu))
    # sun low on the horizon, right of centre
    cx, cy, r = 360, 132, 22
    for y in range(cy - r, cy + r):
        for x in range(cx - r, cx + r):
            d = math.hypot(x - cx, y - cy)
            if d < r and 0 <= y < H:
                img[y, x] = hx("#fff0b8") if d < r - 3 else hx("#ffd888")
    # a few long clouds
    rng = random.Random(3)
    for (cx, cy, L) in ((90, 40, 70), (210, 62, 90), (430, 30, 60), (300, 90, 50)):
        for k in range(L):
            x = cx + k; th = int(3 + 2 * math.sin(k / L * math.pi))
            for j in range(th):
                if 0 <= x < W: img[cy + j, x] = hx("#f6c8a0") if j == 0 else hx("#c9789a")

def ridge(img, base_y, amp, freq, col, seed, jag=0.0):
    rng = random.Random(seed)
    ph = [rng.uniform(0, 6.28) for _ in range(3)]
    for x in range(W):
        h = base_y - amp * (.55 * math.sin(x * freq + ph[0]) + .3 * math.sin(x * freq * 2.3 + ph[1]) + .15 * math.sin(x * freq * 5.1 + ph[2]))
        if jag: h -= jag * abs(math.sin(x * .37 + ph[2])) * (rng.random() < .5)
        for y in range(int(h), H):
            img[y, x] = col

def tree_line(img, base_y, col, col_dark, seed, density=.5):
    rng = random.Random(seed)
    x = 0
    while x < W:
        h = rng.randint(8, 16); w = rng.randint(5, 9)
        for y in range(base_y - h, base_y + 2):
            half = (y - (base_y - h)) / h * w / 2
            for xx in range(int(x - half), int(x + half) + 1):
                if 0 <= xx < W and 0 <= y < H:
                    img[y, xx] = col if xx < x else col_dark
        x += rng.randint(3, int(10 / density))

def paste(img, spr_rgba, x, y):
    h, w = spr_rgba.shape[:2]
    for j in range(h):
        for i in range(w):
            if spr_rgba[j, i, 3] > 0 and 0 <= y + j < H and 0 <= x + i < W:
                img[y + j, x + i] = spr_rgba[j, i, :3]

def warm(img, y0):
    """evening light on the foreground."""
    img[y0:] = img[y0:] * np.array([1.0, .82, .7])

def title():
    img = np.zeros((H, W, 3))
    sky(img)
    ridge(img, 150, 26, .012, hx("#9a6a8a"), 1, jag=4)        # far Carpathians
    ridge(img, 166, 18, .018, hx("#6e4e6e"), 2, jag=3)
    ridge(img, 182, 12, .025, hx("#4a4a5a"), 3)
    tree_line(img, 184, hx("#3a4a3a"), hx("#2e3a2e"), 4)
    ridge(img, 196, 6, .03, hx("#4e5a2a"), 5)                  # meadow
    for y in range(196, H):
        for x in range(W):
            v = .35 + .12 * math.sin(x * .05 + y * .3) + .1 * ((x * 7 + y * 13) % 5 == 0)
            img[y, x] = rc("grass", art2.quant(v, x, y, band=.35))
    rng = random.Random(9)
    for _ in range(900):  # grass blades
        x, y = rng.randrange(W), rng.randrange(200, H)
        img[y, x] = rc("grass", 4); img[min(H - 1, y + 1), x] = rc("grass", 1)
    # field rows on the right
    for row in range(5):
        y = 236 + row * 9
        for x in range(300, 470):
            img[y, x] = rc("soil", 3); img[y + 1, x] = rc("soil", 2); img[y + 2, x] = rc("soil", 1)
            if (x + row * 3) % 9 == 0:
                for k in range(5): img[y - k, x] = rc("straw", 4 if k > 2 else 3)
    # sprites: house, haystack, fence, apple tree, oaks
    art2.GLASS.clear()
    house = art2.house_sprite()
    hs = MA.sprite_rgba(house, 96, 88)
    paste(img, hs[0], 60, 170)
    for (x, y, hi) in art2.GLASS:   # lit windows
        img[170 + hs[2] + y, 60 + hs[1] + x] = hx("#ffe39a") if hi else hx("#f6c25a")
    paste(img, MA.sprite_rgba(art2.haystack(), 32, 48)[0], 200, 214)
    paste(img, MA.sprite_rgba(art2.haystack(), 32, 48)[0], 236, 222)
    tree, ov = S4.tree_apple()
    t = tree.copy(); m = ov[2][:, :, 3] > 0; t[m] = ov[2][m]
    paste(img, t, 440, 160)
    paste(img, MA.sprite_rgba(art2.tree_sprite(9), 64, 80)[0], 4, 178)
    fs = S4.fence_sheet()
    for k in range(9):
        mask = (8 if k > 0 else 0) | (2 if k < 8 else 0)
        paste(img, fs[:, mask * 16:(mask + 1) * 16], 290 + k * 16, 214)
    farmer = MA.grid_img(MA.SIDE_TOP + MA.SIDE_LEGS_A)
    paste(img, farmer, 262, 246)
    warm(img, 150)
    # chimney smoke
    for k, (dx, dy, r) in enumerate(((0, 0, 3), (3, -8, 4), (1, -17, 5), (5, -27, 5))):
        cx, cy = 60 + 66 + dx, 170 + 2 + dy
        for y in range(int(cy - r), int(cy + r)):
            for x in range(int(cx - r), int(cx + r)):
                if math.hypot(x - cx, y - cy) < r and (x + y) % 2 == 0 and 0 <= y < H:
                    img[y, x] = img[y, x] * .5 + hx("#e8d8c8") * .5
    return np.clip(img, 0, 255).astype(np.uint8)

# ---------------------------------------------------------------- logo
GLYPHS = {
    "M": ["X...X", "XX.XX", "X.X.X", "X.X.X", "X...X", "X...X", "X...X"],
    "y": [".....", ".....", "X...X", "X...X", ".XXXX", "....X", "XXXX."],
    "F": ["XXXXX", "X....", "X....", "XXXX.", "X....", "X....", "X...."],
    "a": [".....", ".....", ".XXX.", "....X", ".XXXX", "X...X", ".XXXX"],
    "r": [".....", ".....", "X.XX.", "XX..X", "X....", "X....", "X...."],
    "m": [".....", ".....", "XX.X.", "X.X.X", "X.X.X", "X.X.X", "X.X.X"],
    " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
}

def logo():
    text = "My Farm"
    S = 5  # pixel scale of the glyphs
    gw, gh = 5, 7
    w = sum((gw + 1) * S for _ in text) + 12
    h = (gh + 2) * S + 16
    mask = np.zeros((h, w), bool)
    x = 6
    for ch in text:
        g = GLYPHS[ch]
        for j, row in enumerate(g):
            for i, c in enumerate(row):
                if c == "X":
                    mask[8 + j * S:8 + (j + 1) * S, x + i * S:x + (i + 1) * S] = True
        x += (gw + 1) * S if ch != " " else 3 * S
    out = np.zeros((h, w, 4), np.uint8)
    ys = np.nonzero(mask)[0]; y0, y1 = ys.min(), ys.max()
    # drop shadow
    sh = np.zeros_like(mask); sh[3:, 3:] = mask[:-3, :-3]
    out[sh & ~mask] = (*hx("#2a1608").astype(int), 200)
    # thick dark outline
    pm = np.pad(mask, 2)
    ring = np.zeros_like(mask)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            if abs(dx) + abs(dy) <= 3:
                ring |= pm[2 + dy:2 + dy + h, 2 + dx:2 + dx + w]
    ring &= ~mask
    out[ring] = (*hx("#3a2010").astype(int), 255)
    # golden straw fill, light at the top, darker at the bottom, with a highlight line
    for y in range(h):
        for x in range(w):
            if mask[y, x]:
                t = (y - y0) / max(1, (y1 - y0))
                i = 5 if t < .15 else (4 if t < .45 else (3 if t < .75 else 2))
                c = rc("straw", i)
                if t > .5 and (x + y) % 2 == 0 and abs(t - .75) < .04: c = rc("straw", 2)
                out[y, x] = (*np.clip(c, 0, 255).astype(int), 255)
    # top-left inner highlight
    for y in range(1, h):
        for x in range(1, w):
            if mask[y, x] and not mask[y - 1, x]:
                out[y, x, :3] = rc("straw", 5) * .6 + 255 * .4
    big = out
    return big

if __name__ == "__main__":
    os.makedirs(os.path.join(OUT, "ui"), exist_ok=True)
    Image.fromarray(title(), "RGB").save(os.path.join(OUT, "ui", "title.png"))
    Image.fromarray(logo(), "RGBA").save(os.path.join(OUT, "ui", "logo.png"))
    print("ok")
