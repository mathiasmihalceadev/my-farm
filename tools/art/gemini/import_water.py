"""Import water.png (lily pads, cattails, rocks and a log in water, ripple frames).

Run from this folder:  python3 import_water.py
Writes into public/assets/sprites/water/ and sprites/fx/ripple.png (see docs/ASSETS.md).

The sheet is a transparent PNG (not magenta), so the alpha is used as is. One scale for the
whole sheet keeps the objects proportional to each other: a lily pad comes out about one tile.
The pale water rings drawn around rocks, reeds and the log are kept: on the game's water they
read as the wet line where the object breaks the surface.
"""
from common import *

SCALE = 0.125

# (name, row, column) in reading order of the sheet, and the canvas it goes on (bottom-centre).
OBJECTS = {
    "lily-pink": ((0, 0), (16, 16)),
    "lily-white": ((0, 1), (16, 16)),
    "lily-cluster": ((0, 2), (16, 16)),
    "cattail": ((0, 3), (24, 32)),
    "cattail-big": ((0, 4), (40, 40)),
    "rock-small": ((1, 0), (16, 16)),
    "rock": ((1, 1), (24, 16)),
    "log": ((1, 2), (32, 24)),
}
RIPPLES = [(1, 3), (1, 4), (1, 5)]


def load_rgba(name):
    a = np.asarray(Image.open(os.path.join(SRC, name)).convert("RGBA"))
    return a


def fit_alpha(obj, scale, cut=.45, drop=.3, outline=.55):
    """Block resample: a game pixel is opaque when >= cut of its source block is (alpha > 160);
    its colour is the mean of the brighter (1-drop) part of the block, so the sheet's dark lines
    don't swamp small leaves and petals. Colours are then reduced to the sprite's own 14 (keeps the
    pinks and whites the shared palette lacks), with the selective outline."""
    oh, ow = obj.shape[:2]
    nw, nh = max(1, round(ow * scale)), max(1, round(oh * scale))
    ys = np.minimum((np.arange(oh) * nh / oh).astype(int), nh - 1)
    xs = np.minimum((np.arange(ow) * nw / ow).astype(int), nw - 1)
    a = obj[..., 3] > 160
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
    q = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).quantize(14, method=Image.MEDIANCUT, dither=Image.NONE).convert("RGB")
    out[..., :3] = np.asarray(q) * (out[..., 3:] > 0)
    if outline:
        a2 = out[..., 3] > 0
        p = np.pad(a2, 1)
        hard = a2 & (~p[2:, 1:-1] | ~p[1:-1, 2:])
        c = out[..., :3].astype(float)
        c[hard] = c[hard] * (1 - outline) + OUTLINE * outline
        out[..., :3] = np.clip(c, 0, 255).astype(np.uint8)
    return out


def ripple_frames():
    """Three widening rings (1 px ellipses), pale and half see-through, on a 24x16 strip."""
    frames = []
    for rx, ry, alpha in ((3.2, 1.8, 220), (6.2, 3.3, 180), (9.4, 4.8, 120)):
        f = np.zeros((16, 24, 4), np.uint8)
        for y in range(16):
            for x in range(24):
                d = ((x + .5 - 12) / rx) ** 2 + ((y + .5 - 8) / ry) ** 2
                if abs(d - 1) < .9 / max(rx, ry) * 2.2:
                    light = y < 8
                    f[y, x] = (236, 246, 250, alpha) if light else (184, 214, 228, alpha)
        frames.append(f)
    return frames


def main():
    rgba = load_rgba("water.png")
    # thin ripple lines are semi-transparent: count anything visible
    vis = rgba.copy(); vis[..., 3] = np.where(rgba[..., 3] > 12, 255, 0)
    rows = components(vis, min_area=60, merge=8)
    preview_boxes(vis, rows, os.path.join(HERE, "preview", "water_boxes.png"))
    out = []
    for name, ((r, c), (W, H)) in OBJECTS.items():
        obj = crop(rgba, rows[r][c])
        small = fit_alpha(obj, SCALE)
        save(place(small, W, H), f"sprites/water/{name}.png")
        out.append(place(small, W, H))
    frames = ripple_frames()
    save(np.concatenate(frames, axis=1), "sprites/fx/ripple.png")
    board(out + frames, os.path.join(HERE, "preview", "water.png"), bg=(46, 92, 128))


if __name__ == "__main__":
    main()
