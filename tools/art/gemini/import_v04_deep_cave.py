"""v0.4 stage 5 assets: the deep cave (sheet 29) and Vâlva Băilor (sheet 30).

Run from this folder:  python3 import_v04_deep_cave.py [tiles|objects|webs|bat|spider|valva|icons|sketches ...]
Sources (source/): v04_29_deep_cave.jpg, v04_30_valva.jpg (Gemini sheets on magenta; copies of
                   sheet29_deep_cave.jpg and sheet30_valva.jpg).
Writes (public/assets/):
  tilesets/deep-cave.png + deep-cave.json   the deep cave's own tileset (floor, film of water, lake water in two
                                            frames, wall top, faces, a chasm, shores in four directions, plank bridge)
  sprites/deepcave/*.png                    crystals (with .light glows), stalactites, column, mine support, mine cart,
                                            rock fall, webs (threads keyed off their dark stone), cocoon, web glob,
                                            Vâlva's lantern on the shore
  sprites/enemy/bat.png + .json (16x16)     the real bat: sleep, fly, dive, hit, dead (replaces the placeholder)
  sprites/enemy/spider.png + .json (32x32)  idle, walk, rear, lunge, spit, hit, dead
  sprites/enemy/valva.png + .json (64x64)   the woman: idle, walk, gold dust, rocks, change, kneel, hit, at peace
  sprites/enemy/valva-toad.png + .json (64x48)  the stone toad: idle, hop, slam (cracks recoloured), hit
  items/item.gold-nugget.png, product.stone-heart.png, product.spider-silk.png
  sprites/journal/{valva,mine}.png          ink sketches for the chapter's pages
Previews in preview/v04d_*.png, manifest in manifests/v04_deep_cave.json.

Same pipeline as import_v04_story / import_v04_combat: soft magenta key (key2), demagenta, one scale per
creature, block "mode" resample, own colours, selective outline, bottom-centre anchors.
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

import common
from common import ASSETS, HERE, load, crop, board
import import_v03_items as items
from import_v03_items import fit, centred, bottom, trim, prep, region, write
import import_v04_combat as v4
import import_v04_story as v4s

PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v04_deep_cave.json")
S29 = "v04_29_deep_cave.jpg"
S30 = "v04_30_valva.jpg"


def show(objs, name, scale=5, bg=(98, 140, 60)):
    items.preview(objs, name, scale=scale, bg=bg)
    os.replace(os.path.join(PREVIEW, f"v03_items_{name}.png"), os.path.join(PREVIEW, f"v04d_{name}.png"))


def fit_n(objs, s, k=16, line=.6, colours="own"):
    return [fit(o, s, colours=colours, k=k, line=line)[0] for o in objs]


def shrink_to(f, W, H):
    """A frame that came out a pixel or two too big: nearest-neighbour down to fit (rare)."""
    if f.shape[1] <= W and f.shape[0] <= H:
        return f
    return trim(np.asarray(Image.fromarray(f).resize((min(W, f.shape[1]), min(H, f.shape[0])), Image.NEAREST)))


def sheet_json(rel, frame, rows, fps=None, mirror=True):
    meta = {"frame": list(frame), "mirrorLeft": mirror, "rows": rows}
    if fps:
        meta["fps"] = fps
    with open(os.path.join(ASSETS, rel), "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")


def grid(rows_out, W, H, cols):
    """Rows of frames (each list repeated up to `cols`), bottom-centred in W×H cells."""
    lines = []
    for _, fs in rows_out:
        fs = (fs * cols)[:cols]
        lines.append(np.concatenate([bottom(shrink_to(f, W, H), W, H) for f in fs], 1))
    return np.concatenate(lines, 0)


# ================================================================= sheet 29: ground tiles
def tiles():
    raw = np.asarray(load(S29))[..., :3].copy()
    rgba, rows = v4.sheet(S29)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    r0, r1 = R(0), R(1)
    tex = lambda b, inset=.22: detail(raw, b, inset)
    floor1, floor2, film = tex(r0[0]), tex(r0[1]), tex(r0[2])
    water1, water2 = tex(r0[3], .08), tex(r0[4], .08)
    # the wall pieces and the shore are not textures: resampled whole (no seamless cross-fade on their edges)
    whole = lambda b: detail(raw, b, .03, seam=False, contrast=1.15)
    wall_top, face, drip, shore = whole(r1[0]), whole(r1[1]), whole(r1[2]), whole(r1[3])
    # faces repeat side by side: their left and right edges are blended
    def wrap_x(t, w=2):
        t = t.copy()
        for k in range(w):
            a = (k + 1) / (w + 1) * .5
            l, r = t[:, k].copy(), t[:, -1 - k].copy()
            t[:, k] = l * (1 - a) + r * a
            t[:, -1 - k] = r * (1 - a) + l * a
        return t
    face, drip = wrap_x(face), wrap_x(drip)
    # the chasm: the wall top's darkness, deeper, no rim
    chasm = np.full((16, 16, 3), 0.0) + wall_top[2:8].reshape(-1, 3).mean(0) * .55
    rng = np.random.default_rng(29)
    chasm *= (1 + ndimage.gaussian_filter(rng.normal(0, .25, (16, 16)), 1.2, mode="wrap"))[..., None]
    # the plank bridge: drawn as an object on the sheet (planks left to right over a dark gap)
    bridge_src = prep(crop(rgba, r_bridge(rgba, rows), pad=2))
    bridge = np.asarray(Image.fromarray(bridge_src).resize((16, 16), Image.BOX)).astype(float)
    ba = bridge[..., 3:4] / 255
    bridge = bridge[..., :3] * ba + chasm * (1 - ba)
    # four shores from the one with the water on its right
    shore_e = shore
    shore_w = shore[:, ::-1]
    shore_s = np.rot90(shore, -1)          # water below
    shore_n = np.rot90(shore, 1)           # water above
    # a touch darker than the sheet: under the lantern's warm light the pale stone washed out
    floors = items_quant([t * .86 for t in (floor1, floor2, film, shore_e, shore_w, shore_n, shore_s)], 14)
    waters = items_quant([water1, water2], 8)
    walls = items_quant([wall_top, face, drip, chasm], 14) + items_quant([bridge], 10)
    names = [("deep-floor", floors[0], []), ("deep-floor-2", floors[1], []), ("deep-floor-wet", floors[2], []),
             ("deep-water", waters[0], ["water"]), ("deep-water@1", waters[1], ["water"]),
             ("deep-wall", walls[0], ["collision"]), ("deep-wall-face", walls[1], ["collision"]), ("deep-wall-drip", walls[2], ["collision"]),
             ("deep-shore-e", floors[3], []), ("deep-shore-w", floors[4], []), ("deep-shore-n", floors[5], []), ("deep-shore-s", floors[6], []),
             ("deep-chasm", walls[3], ["collision"]), ("deep-bridge", walls[4], ["path"]),
             # the same planks turned for a crossing that runs north-south
             ("deep-bridge-v", np.ascontiguousarray(np.rot90(walls[4])), ["path"])]
    cols = 8
    n = len(names)
    rows_n = (n + cols - 1) // cols
    img = np.zeros((rows_n * 16, cols * 16, 4), np.uint8)
    meta_tiles = []
    for i, (nm, t, props) in enumerate(names):
        y, x = (i // cols) * 16, (i % cols) * 16
        img[y:y + 16, x:x + 16, :3] = t
        img[y:y + 16, x:x + 16, 3] = 255
        meta_tiles.append({"id": i, "type": nm, "properties": [{"name": p, "type": "bool", "value": True} for p in props]})
    common.save(img, "tilesets/deep-cave.png")
    ts = {"type": "tileset", "version": "1.10", "tiledversion": "1.11.0", "name": "deep-cave", "image": "deep-cave.png",
          "imagewidth": cols * 16, "imageheight": rows_n * 16, "tilewidth": 16, "tileheight": 16, "margin": 0, "spacing": 0,
          "columns": cols, "tilecount": rows_n * cols, "tiles": meta_tiles}
    with open(os.path.join(ASSETS, "tilesets", "deep-cave.json"), "w") as fh:
        json.dump(ts, fh, indent=1); fh.write("\n")
    items.MAN.append({"file": "tilesets/deep-cave.png", "kind": "tileset", "size": [16, 16], "source": S29 + " rows 1-2, row 3 bridge",
                      "notes": ", ".join(n for n, _, _ in names)})
    # preview: a small patch of floor, a lake with shores, a wall, a bridge over the chasm
    show([[np.dstack([t, np.full((16, 16), 255, np.uint8)]) for _, t, _ in names]], "tiles", scale=6, bg=(20, 20, 24))
    return img


def detail(raw, box, inset, seam=True, contrast=1.3):
    """A ground tile from a painted square: its middle part (stones come out a few pixels wide instead of
    a blur), sharpened, Lanczos down to 16x16, edges cross-faded to tile, contrast lifted."""
    from PIL import ImageFilter
    x0, y0, x1, y1 = box
    dx, dy = int((x1 - x0) * inset), int((y1 - y0) * inset)
    t = np.clip(raw[y0 + dy:y1 - dy, x0 + dx:x1 - dx], 0, 255).astype(np.uint8)
    im = Image.fromarray(t).filter(ImageFilter.UnsharpMask(radius=3, percent=90, threshold=2))
    small = np.asarray(im.resize((16, 16), Image.LANCZOS)).astype(float)
    if seam:
        small = v4s.seamless(small, 2)
    m = small.reshape(-1, 3).mean(0)
    return np.clip(m + (small - m) * contrast, 0, 255)


def r_bridge(rgba, rows):
    return sorted(rows[2], key=lambda b: b[0])[7]


def items_quant(tiles, k):
    return v4s.quantize([np.clip(t, 0, 255).astype(float) for t in tiles], k)


# ================================================================= sheet 29: objects
def objects():
    rgba, rows = v4.sheet(S29)
    r2 = sorted(rows[2], key=lambda b: b[0])
    names = [("crystal-big", r2[0], (32, 32)), ("crystal-small", r2[1], (16, 16)), ("stalactites", r2[2], (16, 32)),
             ("column", r2[3], (16, 48)), ("mine-support", r2[4], (32, 48)), ("mine-cart", r2[5], (32, 24))]
    out = []
    for nm, b, size in names:
        o = prep(crop(rgba, b, pad=4))
        s = min(size[0] / o.shape[1], size[1] / o.shape[0])
        f = fit(o, s, colours="own", k=16, line=.55)[0]
        img = write(bottom(shrink_to(f, *size), *size), f"sprites/deepcave/{nm}.png", "sprite", f"{S29} ({b[0]},{b[1]})", f"scale {s:.4f}")
        out.append(img)
    # glows of the crystals, drawn over the dark (kind light: soft, additive)
    for nm, size in (("crystal-big", (32, 32)), ("crystal-small", (16, 16))):
        out.append(write(glow(size, (150, 210, 255)), f"sprites/deepcave/{nm}.light.png", "light", "drawn", "soft cyan glow"))
    # the rock fall: a tunnel mouth choked with rubble, kept whole (it stands in a tunnel between walls)
    x0, y0, x1, y1 = r2[6]
    o = rgba[y0 + 6:y1 - 6, x0 + 6:x1 - 6].copy()
    o[..., 3] = 255
    s = 32 / o.shape[1]
    f = fit(o, sx=32 / o.shape[1], sy=32 / o.shape[0], colours="own", k=16, line=0)[0]
    f[..., 3] = 255
    out.append(write(f, "sprites/deepcave/rock-fall.png", "sprite", f"{S29} ({x0},{y0})", f"whole square, scale {s:.4f}"))
    show([out], "objects", scale=5, bg=(30, 32, 40))


def glow(size, rgb, peak=.75):
    W, H = size
    yy, xx = np.mgrid[0:H, 0:W]
    cx, cy = W / 2 - .5, H * .55
    d = np.hypot((xx - cx) / (W / 2), (yy - cy) / (H / 2))
    a = np.clip(1 - d, 0, 1) ** 1.6 * peak
    out = np.zeros((H, W, 4), np.uint8)
    out[..., :3] = rgb
    out[..., 3] = (a * 255).astype(np.uint8)
    return out


# ================================================================= sheet 29: webs
def threads(src_rgb, box, size, keep_rim=False):
    """White threads on dark stone: thread pixels (bright, grey) become an alpha mask; downscaled by
    coverage so a 2 px line still shows as one pixel."""
    x0, y0, x1, y1 = box
    t = src_rgb[y0:y1, x0:x1].astype(float)
    lum = t @ np.array([.3, .59, .11])
    sat = t.max(-1) - t.min(-1)
    # the stone around is 40-110; threads are 150+ and nearly grey
    m = np.clip((lum - 120) / 70, 0, 1) * (sat < 60)
    W, H = size
    small = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).resize((W, H), Image.BOX)).astype(float) / 255
    a = np.clip(small * 3.2, 0, 1)
    a[a < .3] = 0
    out = np.zeros((H, W, 4), np.uint8)
    shade = np.clip(205 + 45 * a, 0, 255)
    out[..., 0] = shade
    out[..., 1] = shade
    out[..., 2] = np.clip(shade + 8, 0, 255)
    out[..., 3] = (np.where(a > 0, .55 + .4 * a, 0) * 255).astype(np.uint8)
    return out


def webs():
    raw = np.asarray(load(S29))[..., :3].copy()
    rgba, rows = v4.sheet(S29)
    r5 = sorted(rows[5], key=lambda b: b[0])
    tunnel = threads(raw, r5[0], (32, 32))
    floor = threads(raw, r5[1], (32, 32))
    out = [write(tunnel, "sprites/deepcave/web-tunnel.png", "light", f"{S29} ({r5[0][0]},{r5[0][1]})", "threads keyed off the dark stone"),
           write(floor, "sprites/deepcave/web-floor.png", "light", f"{S29} ({r5[1][0]},{r5[1][1]})", "threads keyed off the dark stone")]
    co = prep(crop(rgba, r5[2], pad=4))
    s = min(16 / co.shape[1], 24 / co.shape[0])
    out.append(write(bottom(fit(co, s, colours="own", k=10, line=.5)[0], 16, 24), "sprites/deepcave/cocoon.png", "sprite", f"{S29} ({r5[2][0]},{r5[2][1]})", f"scale {s:.4f}"))
    gl = prep(crop(rgba, r5[3], pad=4))
    out.append(write(centred(fit(gl, 8 / max(gl.shape[:2]), colours="own", k=6, line=0)[0], 8, 8), "sprites/deepcave/web-glob.png", "sprite", f"{S29} ({r5[3][0]},{r5[3][1]})"))
    # spider silk icon: the glob, bigger
    out.append(write(centred(fit(gl, 13 / max(gl.shape[:2]), colours="own", k=8, line=.4)[0], 16, 16), "items/product.spider-silk.png", "icon", f"{S29} ({r5[3][0]},{r5[3][1]})", "the web glob at icon size"))
    show([out], "webs", scale=6, bg=(40, 42, 50))


# ================================================================= sheet 29: the bat
def bat():
    rgba, rows = v4.sheet(S29)
    r3 = sorted(rows[3], key=lambda b: b[0])
    objs = [prep(crop(rgba, b, pad=4)) for b in r3]
    # one scale: a flying bat's wingspan fills the 16 px frame
    s = 15 / max(o.shape[1] for o in objs[1:7])
    fr = fit_n(objs, s, k=10, line=.5)
    hang, flying, front, dead = fr[0], fr[1:7], fr[7], fr[8]
    rows_out = [("sleep", [hang]), ("fly", flying), ("dive", [front, flying[2], front, flying[2]]), ("hit", [front]), ("dead", [dead])]
    img = grid(rows_out, 16, 16, 6)
    write(img, "sprites/enemy/bat.png", "sheet", S29 + " row 4", f"scale {s:.4f}, 16x16 frames, 6 per row")
    sheet_json("sprites/enemy/bat.json", (16, 16), [n for n, _ in rows_out], fps={"tool": 12})
    v4s.unplaceholder("sprites/enemy/bat.png")
    # a bat wing for the remedies: the left wing of a gliding frame, as an icon
    wing = objs[1].copy()
    wing[:, wing.shape[1] // 2:] = 0
    wing = trim(wing)
    write(centred(fit(wing, 13 / max(wing.shape[:2]), colours="own", k=8, line=.5)[0], 16, 16), "items/product.bat-wing.png", "icon", S29 + " row 4 #1", "one wing of the gliding bat")
    show([[bottom(shrink_to(f, 16, 16), 16, 16) for f in fr]], "bat", scale=8, bg=(40, 42, 50))


# ================================================================= sheet 29: the spider
def spider():
    rgba, rows = v4.sheet(S29)
    r4 = sorted(rows[4], key=lambda b: b[0])
    objs = [prep(crop(rgba, b, pad=4)) for b in r4]
    # dog-sized: a walking spider is ~28 px across (the farmer is 32 px tall)
    s = 28 / float(np.median([o.shape[1] for o in objs[1:5]]))
    fr = fit_n(objs, s, k=14, line=.55)
    idle, walk, rear, lunge, spit, hit, dead = fr[0], fr[1:5], fr[5], fr[6], fr[7:9], fr[9], fr[10]
    rows_out = [("idle-right", [idle, idle, walk[0], idle]), ("walk-right", walk), ("rear-right", [rear]), ("lunge-right", [lunge]),
                ("spit-right", [spit[0], spit[0], spit[1], spit[1]]), ("hit", [hit]), ("dead", [dead])]
    img = grid(rows_out, 32, 32, 4)
    write(img, "sprites/enemy/spider.png", "sheet", S29 + " row 5", f"scale {s:.4f}, 32x32 frames (the rearing pose needs the height)")
    sheet_json("sprites/enemy/spider.json", (32, 32), [n for n, _ in rows_out], fps={"tool": 8})
    show([[bottom(shrink_to(f, 32, 32), 32, 32) for f in fr]], "spider", scale=5, bg=(40, 42, 50))


# ================================================================= sheet 30: Vâlva Băilor
# cells by hand (the gold dust and the falling rocks are loose specks that the component finder splits off)
WOMAN = {
    "idle": [(30, 10, 205, 290), (245, 10, 420, 290), (450, 10, 615, 290), (680, 10, 840, 290)],
    "walk": [(25, 298, 190, 575), (238, 298, 395, 575), (462, 298, 620, 575), (673, 298, 840, 575),
             (895, 296, 1068, 575), (1112, 296, 1280, 575), (1326, 296, 1500, 575), (1545, 296, 1716, 575)],
    "dust": [(5, 590, 232, 864), (234, 590, 482, 864), (486, 590, 740, 864), (758, 590, 932, 864)],
    "rocks": [(5, 866, 230, 1160), (231, 866, 450, 1160)],
    "change": [(10, 1205, 205, 1410), (225, 1205, 440, 1410), (440, 1205, 675, 1410)],
    "kneel": [(5, 1700, 225, 1905), (228, 1700, 455, 1905)],
    "end": [(5, 1910, 215, 2188), (220, 1910, 455, 2188), (480, 1910, 655, 2188)],
}
TOAD = [(10, 1440, 245, 1640), (250, 1440, 490, 1640), (505, 1440, 725, 1640), (735, 1440, 985, 1640),
        (1000, 1440, 1215, 1640), (1230, 1430, 1478, 1640), (1480, 1440, 1720, 1660)]


def warm_lantern(f):
    """Pink lantern glass (the kneeling frames) becomes warm yellow."""
    c = f[..., :3].astype(int)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    pink = (f[..., 3] > 0) & (R > 150) & (B > G + 25) & (R > G + 40)
    out = f.copy()
    lum = (R * .3 + G * .59 + B * .11)
    k = np.clip((lum - 90) / 140, 0, 1)
    out[pink, 0] = np.clip(230 + 25 * k[pink], 0, 255)
    out[pink, 1] = np.clip(150 + 80 * k[pink], 0, 255)
    out[pink, 2] = np.clip(50 + 60 * k[pink], 0, 255)
    return out


def gold(f):
    """Pink-cast warm pixels (glow, sparks, lantern glass bled with magenta) become gold by brightness;
    browns and the white dress (blue below green) are left alone."""
    c = f[..., :3].astype(int)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    pink = (f[..., 3] > 0) & (((R > G + 25) & (B > G - 6) & (R > 110)) | ((R > 170) & (R > G + 68) & (B >= .75 * G)))
    out = f.copy()
    lum = (R * .3 + G * .59 + B * .11)
    k = np.clip((lum - 70) / 150, 0, 1)
    out[pink, 0] = np.clip(150 + 105 * k[pink], 0, 255)
    out[pink, 1] = np.clip(92 + 120 * k[pink], 0, 255)
    out[pink, 2] = np.clip(34 + 70 * k[pink], 0, 255)
    return out


def grey_cracks(f):
    """The slam's cracks came out dark magenta/purple: dark grey-brown, like split stone."""
    c = f[..., :3].astype(int)
    R, G, B = c[..., 0], c[..., 1], c[..., 2]
    purple = (f[..., 3] > 0) & (np.minimum(R, B) > G + 18)
    out = f.copy()
    lum = (R * .3 + G * .59 + B * .11)
    k = np.clip(lum / 160, 0, 1)
    out[purple, 0] = (52 + 40 * k[purple]).astype(np.uint8)
    out[purple, 1] = (44 + 34 * k[purple]).astype(np.uint8)
    out[purple, 2] = (38 + 28 * k[purple]).astype(np.uint8)
    return out


def valva():
    rgba = v4.key2(load(S30))
    cut = lambda b: prep(trim(items.keep_big(region(rgba, b, pad=0), .02)))
    W = {n: [cut(b) for b in bs] for n, bs in WOMAN.items()}
    # the toad's cracks are purple before any colour reduction: recolour on the source
    T = [grey_cracks(cut(b)) for b in TOAD]
    W["kneel"] = [warm_lantern(o) for o in W["kneel"]]
    # twice a person's height: the standing woman is 56 px (the farmer ~28)
    s = 56 / float(np.median([o.shape[0] for o in W["idle"]]))
    fw = {n: fit_n(os_, s, k=20, line=.55) for n, os_ in W.items()}
    # the lantern's glow and the gold dust took a pink cast from the magenta: gold again
    fw = {n: [gold(f) for f in fs] for n, fs in fw.items()}
    # the toad: huge, its widest pose (the slam with its cracks) fills the 64 px frame
    st = 64 / max(o.shape[1] for o in T)
    ft = [grey_cracks(f) for f in fit_n(T, st, k=18, line=.55)]
    # the third change frame is the toad itself: at the toad's scale, so the switch of sheets does not jump
    fw["change"][2] = grey_cracks(fit(W["change"][2], st, colours="own", k=18, line=.55)[0])
    i, wk, d, r, ch, kn, end = fw["idle"], fw["walk"], fw["dust"], fw["rocks"], fw["change"], fw["kneel"], fw["end"]
    two = lambda a, b: [a, a, b, b]
    woman = [("idle-down", two(i[0], i[1])), ("idle-up", [i[2]]), ("idle-right", [i[3]]),
             ("walk-right", wk[:4]), ("walk-down", wk[4:]), ("dust-right", d), ("rocks", two(r[0], r[1])),
             ("change", [ch[0], ch[1], ch[2], ch[2]]), ("tired", two(kn[0], kn[1])), ("hit", [end[0]]), ("calm", [end[2]]),
             ("fade", [end[2]])]
    img = grid(woman, 64, 64, 4)
    write(img, "sprites/enemy/valva.png", "sheet", S30 + " rows 1-5, 7-8", f"scale {s:.4f} (toad frame of the change {st:.4f}), 64x64 frames")
    sheet_json("sprites/enemy/valva.json", (64, 64), [n for n, _ in woman], fps={"tool": 6})
    toad = [("idle-right", two(ft[0], ft[1])), ("hop-right", [ft[2], ft[3], ft[4], ft[4]]), ("slam-right", [ft[5], ft[6], ft[6], ft[6]]),
            ("hit", [grey_cracks(fit(W["end"][1], st, colours="own", k=18, line=.55)[0])])]
    timg = grid(toad, 64, 48, 4)
    write(timg, "sprites/enemy/valva-toad.png", "sheet", S30 + " rows 6, 8", f"scale {st:.4f}, 64x48 frames; slam cracks recoloured grey-brown")
    sheet_json("sprites/enemy/valva-toad.json", (64, 48), [n for n, _ in toad], fps={"tool": 6})
    show([[bottom(shrink_to(f, 64, 64), 64, 64) for f in i + wk[:4]], [bottom(shrink_to(f, 64, 64), 64, 64) for f in wk[4:] + d],
          [bottom(shrink_to(f, 64, 64), 64, 64) for f in r + ch + kn + end], [bottom(shrink_to(f, 64, 48), 64, 48) for f in ft]], "valva", scale=3, bg=(40, 42, 50))


# ================================================================= sheet 30: icons and the lantern on the shore
def icons():
    from import_characters import key2
    rgba = key2(load(S30))
    boxes = [(5, 2190, 110, 2304), (130, 2188, 210, 2304), (238, 2190, 332, 2304)]
    objs = [prep(trim(items.keep_big(region(rgba, b, pad=0), .05))) for b in boxes]
    objs[1] = warm_lantern(objs[1])
    s = items.row_scale([objs[0], objs[2]])
    out = [write(centred(fit(objs[0], s, colours="own", k=10)[0], 16, 16), "items/item.gold-nugget.png", "icon", f"{S30} row 9 #0", f"scale {s:.4f}"),
           write(centred(fit(objs[2], s, colours="own", k=10)[0], 16, 16), "items/product.stone-heart.png", "icon", f"{S30} row 9 #2", f"scale {s:.4f}")]
    lan = warm_lantern(fit(objs[1], 15 / objs[1].shape[0], colours="own", k=10, line=.5)[0])
    out.append(write(bottom(lan, 16, 16), "sprites/deepcave/valva-lantern.png", "sprite", f"{S30} row 9 #1", "her miner's lantern, set down on the shore; glass recoloured warm"))
    out.append(write(glow((16, 16), (255, 205, 120), .7), "sprites/deepcave/valva-lantern.light.png", "light", "drawn", "warm glow"))
    show([out], "deep_icons", scale=6, bg=(40, 42, 50))


# ================================================================= ink sketches for the journal
def sketches():
    from import_characters import key2
    v = key2(load(S30))
    c = key2(load(S29))
    out = []
    for rgba, box, name, src in ((v, WOMAN["idle"][0], "valva", S30), (c, (779, 886, 1006, 1156), "mine", S29)):
        o = prep(trim(region(rgba, box, pad=0)))
        im = Image.fromarray(o)
        sw, sh = v4s.SKETCH
        s = min(sw / o.shape[1], sh / o.shape[0])
        small = np.asarray(im.resize((max(1, round(o.shape[1] * s)), max(1, round(o.shape[0] * s))), Image.LANCZOS))
        pic = v4s.ink(small)
        img = np.zeros((sh, sw, 4), np.uint8)
        y0, x0 = (sh - pic.shape[0]) // 2, (sw - pic.shape[1]) // 2
        img[y0:y0 + pic.shape[0], x0:x0 + pic.shape[1]] = pic
        out.append(write(img, f"sprites/journal/{name}.png", "sprite", f"{src} ({box[0]},{box[1]})", f"ink at scale {s:.4f}"))
    show([out], "sketches", scale=4, bg=(230, 214, 180))


STEPS = {"tiles": tiles, "objects": objects, "webs": webs, "bat": bat, "spider": spider, "valva": valva, "icons": icons, "sketches": sketches}

if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    for step in (sys.argv[1:] or list(STEPS)):
        STEPS[step]()
        print(step)
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else []
    names = {m["file"] for m in items.MAN}
    with open(MANIFEST, "w") as fh:
        json.dump([m for m in old if m["file"] not in names] + items.MAN, fh, indent=1); fh.write("\n")
