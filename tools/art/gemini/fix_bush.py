"""Blackberry bush: the sheet's bare bush is sparse twigs, so use the full round bush from the same sheet
and draw the berry overlays (1-3 clusters) on its foliage."""
import os
import numpy as np
from PIL import Image
from common import ASSETS

S = os.path.join(ASSETS, "sprites")
base = np.asarray(Image.open(os.path.join(S, "bush-round.png")).convert("RGBA")).copy()
Image.fromarray(base, "RGBA").save(os.path.join(S, "bush-blackberry.png"))
H, W = base.shape[:2]
ys, xs = np.nonzero(base[..., 3])
top, bot, left, right = ys.min(), ys.max(), xs.min(), xs.max()
cx = (left + right) // 2
spots = [(cx - 7, top + 8), (cx + 4, top + 5), (cx - 1, top + 14)]
DARK, MID, LIGHT, SHINE = (36, 20, 46), (58, 34, 72), (92, 60, 112), (170, 140, 190)

def cluster(o, x, y):
    for dx, dy in ((0, 0), (3, 0), (1, 2)):
        bx, by = x + dx, y + dy
        for (ox, oy, c) in ((0, 0, LIGHT), (1, 0, MID), (0, 1, MID), (1, 1, DARK)):
            if 0 <= bx + ox < W and 0 <= by + oy < H and base[by + oy, bx + ox, 3]:
                o[by + oy, bx + ox] = (*c, 255)
        if 0 <= bx < W and 0 <= by < H and base[by, bx, 3]: o[by, bx] = (*SHINE, 255)

for k in range(1, 4):
    o = np.zeros_like(base)
    for (x, y) in spots[:k]: cluster(o, x, y)
    Image.fromarray(o, "RGBA").save(os.path.join(S, f"bush-blackberry-fruit-{k}.png"))
print("ok")
