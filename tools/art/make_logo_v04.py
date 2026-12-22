"""The "Beyond the Forest" logo for the title screen, in the style of the old "My Farm" logo (make_stage5.py):
straw-gold pixel letters with a thick dark outline and a drop shadow. Two lines: a small "Beyond the" over a
big "Forest", about as wide as each other.

Usage: python3 tools/art/make_logo_v04.py   (writes public/assets/ui/logo.png)
"""
import os
import numpy as np
from PIL import Image
from art_lib import hx, rc

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "ui", "logo.png")

GLYPHS = {
    "B": ["XXXX.", "X...X", "X...X", "XXXX.", "X...X", "X...X", "XXXX."],
    "F": ["XXXXX", "X....", "X....", "XXXX.", "X....", "X....", "X...."],
    "e": [".....", ".....", ".XXX.", "X...X", "XXXXX", "X....", ".XXX."],
    "y": [".....", ".....", "X...X", "X...X", ".XXXX", "....X", "XXXX."],
    "o": [".....", ".....", ".XXX.", "X...X", "X...X", "X...X", ".XXX."],
    "n": [".....", ".....", "X.XX.", "XX..X", "X...X", "X...X", "X...X"],
    "d": ["....X", "....X", ".XXXX", "X...X", "X...X", "X...X", ".XXXX"],
    "t": [".X...", ".X...", "XXXX.", ".X...", ".X...", ".X..X", "..XX."],
    "h": ["X....", "X....", "X.XX.", "XX..X", "X...X", "X...X", "X...X"],
    "r": [".....", ".....", "X.XX.", "XX..X", "X....", "X....", "X...."],
    "s": [".....", ".....", ".XXXX", "X....", ".XXX.", "....X", "XXXX."],
}


def line_mask(text, s):
    w = sum(6 * s if ch != " " else 3 * s for ch in text) - s
    m = np.zeros((7 * s, w), bool)
    x = 0
    for ch in text:
        if ch == " ":
            x += 3 * s
            continue
        for j, row in enumerate(GLYPHS[ch]):
            for i, c in enumerate(row):
                if c == "X":
                    m[j * s:(j + 1) * s, x + i * s:x + (i + 1) * s] = True
        x += 6 * s
    return m


def logo():
    lines = [line_mask("Beyond the", 3), line_mask("Forest", 6)]
    gap, pad = 6, 8
    w = max(m.shape[1] for m in lines) + 2 * pad
    h = sum(m.shape[0] for m in lines) + gap + 2 * pad
    mask = np.zeros((h, w), bool)
    part = np.zeros((h, w), np.int8) - 1  # which line a pixel belongs to
    y = pad
    for k, m in enumerate(lines):
        x = (w - m.shape[1]) // 2
        mask[y:y + m.shape[0], x:x + m.shape[1]] |= m
        part[y:y + m.shape[0], x:x + m.shape[1]][m] = k
        y += m.shape[0] + gap
    out = np.zeros((h, w, 4), np.uint8)
    sh = np.zeros_like(mask)
    sh[3:, 3:] = mask[:-3, :-3]
    out[sh & ~mask] = (*hx("#2a1608").astype(int), 200)
    pm = np.pad(mask, 2)
    ring = np.zeros_like(mask)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            if abs(dx) + abs(dy) <= 3:
                ring |= pm[2 + dy:2 + dy + h, 2 + dx:2 + dx + w]
    ring &= ~mask
    out[ring] = (*hx("#3a2010").astype(int), 255)
    # golden straw fill per line: light at the top, darker at the bottom, a dithered line low down
    for k in range(len(lines)):
        ys = np.nonzero(part == k)[0]
        y0, y1 = ys.min(), ys.max()
        for yy, xx in zip(*np.nonzero(part == k)):
            t = (yy - y0) / max(1, y1 - y0)
            i = 5 if t < .15 else (4 if t < .45 else (3 if t < .75 else 2))
            c = rc("straw", i)
            if t > .5 and (xx + yy) % 2 == 0 and abs(t - .75) < .04:
                c = rc("straw", 2)
            out[yy, xx] = (*np.clip(c, 0, 255).astype(int), 255)
    for yy in range(1, h):
        for xx in range(w):
            if mask[yy, xx] and not mask[yy - 1, xx]:
                out[yy, xx, :3] = rc("straw", 5) * .6 + 255 * .4
    return out


if __name__ == "__main__":
    im = logo()
    Image.fromarray(im, "RGBA").save(OUT)
    print("ok", im.shape[1], im.shape[0])
