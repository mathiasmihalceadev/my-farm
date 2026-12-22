"""v0.4 stage 2 assets: the Old Bear, the swamp, barriers and abandoned places, the farmer with a bow,
grandfather's journal. They replace the placeholders of tools/art/make_v04_stage2_placeholders.py.

Run from this folder:  python3 import_v04_story.py [bear|swamp|barriers|bow|journal ...]
Sources (source/): v04_19_bear.png, v04_20_swamp.png, v04_21_barriers.png, v04_22_farmer_bow.png,
                   v04_23_journal.png (Gemini sheets on magenta, see "Prompturi Gemini – v0.4").
Writes (public/assets/):
  sprites/enemy/old-bear.png + .json (64x48 frames)       sprites/places/bear-den.png (80x64)
  tilesets/ground.png tiles swamp-0..15, mud, mud-2       sprites/swamp/* (plants, trees, landmarks, walkways)
  sprites/codru/thorn-hedge.png, thorn-cut.png            sprites/places/{house-abandoned,shed-ruin,hollow-tree,stone-pile,camp-cold}.png
  sprites/barriers/* and sprites/places/* for later stages (boulder, rubble, gates, cart, tracks, bundle)
  sprites/farmer.png + farmer.json: rows bow-*, sneak-* appended
  sprites/journal/<sketch>.png (ink on transparent, 84x56)  items: page.*, gear.swamp-boots, product.bear-*, item.swamp-key
Previews in preview/v04s_*.png.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

import common
from common import ASSETS, HERE, load, key, components, crop, board, save
import import_v03_items as items
from import_v03_items import fit, centred, bottom, trim, prep, write
from import_characters import key2
import import_v04_combat as v4

sys.path.insert(0, os.path.join(HERE, ".."))
PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v04_story.json")


def sheet(name):
    return v4.sheet(name)


def obj(rgba, box, pad=4):
    return prep(crop(rgba, box, pad=pad))


def union(*boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def show(objs, name, scale=5):
    items.preview(objs, name, scale=scale)
    os.replace(os.path.join(PREVIEW, f"v03_items_{name}.png"), os.path.join(PREVIEW, f"v04s_{name}.png"))


def unplaceholder(*rels):
    """Drop files from public/assets/placeholders.json once real art replaces them."""
    path = os.path.join(ASSETS, "placeholders.json")
    if not os.path.exists(path):
        return
    left = [p for p in json.load(open(path)) if p not in rels]
    if left:
        json.dump(left, open(path, "w"), indent=2)
    else:
        os.remove(path)


def piece(rgba, box, size, rel, src, anchor="bottom", k=16, line=.6, colours="own"):
    """One object fitted inside size (w, h), aspect kept."""
    o = obj(rgba, box)
    s = min(size[0] / o.shape[1], size[1] / o.shape[0])
    f = fit(o, s, colours=colours, k=k, line=line)[0]
    img = bottom(f, *size) if anchor == "bottom" else centred(f, *size)
    write(img, rel, "sprite", f"{src} ({box[0]},{box[1]})", f"scale {s:.4f}")
    return img


# ================================================================= sheet 19: the Old Bear
def bear():
    src = "v04_19_bear.png"
    rgba, rows = sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    # row 8: the roar to the right comes with a puff of breath, found as its own piece
    r8 = R(8)
    roar = [r8[0], r8[1], union(r8[2], r8[3]), union(r8[4], r8[5])]
    # row 10: the first bear touched the den drawn below it: cut by hand
    hit_down = (60, 1936, 212, 2104)
    r10 = R(10)
    r10[1] = (r10[1][0], r10[1][1], r10[1][2], min(r10[1][3], 2104))
    groups = {
        "idle": R(0), "walk-right": R(1), "walk-down": R(2), "walk-up": R(3), "charge-right": R(4), "charge-down": R(5),
        "paw-right": R(6), "paw-down": R(7), "roar": roar, "tired": R(9), "end": [hit_down, r10[1], r10[2]],
    }
    objs = {n: [obj(rgba, b) for b in bs] for n, bs in groups.items()}
    W, H = 64, 48
    s = 62 / max(o.shape[1] for o in objs["charge-right"])           # the widest stride fills the frame
    fr = {n: [fit(o, s, colours="own", k=18, line=.55)[0] for o in os_] for n, os_ in objs.items()}
    for n, fs in fr.items():
        for i, f in enumerate(fs):
            if f.shape[1] > W or f.shape[0] > H:
                fs[i] = trim(np.asarray(Image.fromarray(f).resize((min(W, f.shape[1]), min(H, f.shape[0])), Image.NEAREST)))
    cell = lambda f: bottom(f, W, H)
    two = lambda a, b: [a, a, b, b]
    i, p = fr["idle"], fr
    rows_out = [
        ("idle-down", two(i[0], i[1])), ("idle-up", two(i[2], i[3])), ("idle-right", two(i[4], i[5])),
        ("walk-right", p["walk-right"]), ("walk-down", p["walk-down"]), ("walk-up", p["walk-up"]),
        ("charge-right", p["charge-right"]), ("charge-down", p["charge-down"]),
        ("rear-right", two(p["paw-right"][0], p["paw-right"][1])), ("swipe-right", two(p["paw-right"][2], p["paw-right"][3])),
        ("rear-down", two(p["paw-down"][0], p["paw-down"][1])), ("swipe-down", two(p["paw-down"][2], p["paw-down"][3])),
        ("roar-down", two(p["roar"][0], p["roar"][1])), ("roar-right", two(p["roar"][2], p["roar"][3])),
        ("tired-down", two(p["tired"][0], p["tired"][1])), ("tired-right", two(p["tired"][2], p["tired"][3])),
        ("hit-down", [p["end"][0]]), ("hit-right", [p["end"][1]]), ("calm", [p["end"][2]]),
    ]
    img = np.concatenate([np.concatenate([cell(f) for f in (fs * 4)[:4]], 1) for _, fs in rows_out], 0)
    write(img, "sprites/enemy/old-bear.png", "sheet", src, f"scale {s:.4f}, 64x48 frames")
    with open(os.path.join(ASSETS, "sprites", "enemy", "old-bear.json"), "w") as fh:
        json.dump({"frame": [W, H], "mirrorLeft": True, "rows": [n for n, _ in rows_out]}, fh, indent=2); fh.write("\n")
    den = bear_den(rgba, src)
    r11 = R(11)
    scratch = piece(rgba, r11[0], (16, 16), "sprites/swamp/claw-marks.png", src, anchor="centre", line=0)
    ic = items.icon_set(rgba, r11[1:3], ["product.bear-claw", "product.bear-fur"], "items", src)[0]
    unplaceholder("sprites/enemy/old-bear.png", "sprites/places/bear-den.png", "items/product.bear-claw.png", "items/product.bear-fur.png")
    show([[cell(f) for f in fs[:4]] for _, fs in rows_out] + [[den, scratch] + ic], "bear", scale=3)


def bear_den(rgba, src):
    """The den was drawn as a cut-out scene (straight top and left edges): a dome-shaped mound is cut
    from it, the cave mouth and its bones in the middle, roots and boulders round it."""
    x0, y0, x1, y1 = 0, 2112, 444, 2304
    o = rgba[y0:y1, x0:x1].copy()
    h, w = o.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    rng = np.random.default_rng(19)
    wob = ndimage.gaussian_filter1d(rng.normal(0, 1, w), 9) * 22
    cx = w * .47
    rx, ry = w * .53, h * 1.02
    inside = ((xx - cx) / rx) ** 2 + ((yy - h) / (ry + wob[None, :])) ** 2 <= 1
    o[..., 3] = np.where(inside, o[..., 3], 0)
    o = prep(trim(o))
    s = min(80 / o.shape[1], 64 / o.shape[0])
    f = fit(o, s, colours="own", k=20, line=.7)[0]
    img = bottom(f, 80, 64)
    write(img, "sprites/places/bear-den.png", "sprite", f"{src} (0,2112)", f"dome cut, scale {s:.4f}")
    return img


# ================================================================= sheet 20: the swamp
def seamless(t, w=3):
    """Cross-fade a texture's opposite edges so it tiles (on the game-sized tile)."""
    t = t.astype(float)
    n = t.shape[0]
    out = t.copy()
    for k in range(w):
        a = (k + 1) / (w + 1) * .5
        out[k] = t[k] * (1 - a) + t[n - 1 - k] * a
        out[n - 1 - k] = t[n - 1 - k] * (1 - a) + t[k] * a
    t = out.copy()
    for k in range(w):
        a = (k + 1) / (w + 1) * .5
        out[:, k] = t[:, k] * (1 - a) + t[:, n - 1 - k] * a
        out[:, n - 1 - k] = t[:, n - 1 - k] * (1 - a) + t[:, k] * a
    return out


def texture(src_rgb, box, inset=.06, median=0):
    """A square ground texture cut from the sheet, down to 16x16 by block means, seamless."""
    x0, y0, x1, y1 = box
    dx, dy = int((x1 - x0) * inset), int((y1 - y0) * inset)
    t = src_rgb[y0 + dy:y1 - dy, x0 + dx:x1 - dx]
    im = Image.fromarray(np.clip(t, 0, 255).astype(np.uint8))
    if median:
        im = im.filter(ImageFilter.MedianFilter(median))
    small = np.asarray(im.resize((16, 16), Image.BOX)).astype(float)
    small = seamless(small)
    return np.clip(small, 0, 255)


def quantize(tiles, k=12):
    """One small palette for a set of ground tiles (pixel art, no gradients)."""
    allpx = np.concatenate([t.reshape(-1, 3) for t in tiles])
    pal = items.own_colours(allpx, k)
    out = []
    for t in tiles:
        d = ((t.reshape(-1, 1, 3) - pal[None]) ** 2).sum(-1)
        out.append(pal[d.argmin(1)].reshape(16, 16, 3).astype(np.uint8))
    return out


def still_water(raw, water_box, weed_box, seed):
    x0, y0, x1, y1 = water_box
    px = raw[y0 + 20:y1 - 20, x0 + 20:x1 - 20].reshape(-1, 3).astype(float)
    lum = px @ np.array([.3, .59, .11])
    lo, mid, hi = (px[(lum >= np.percentile(lum, a)) & (lum <= np.percentile(lum, b))].mean(0) for a, b in ((5, 30), (40, 60), (80, 92)))
    x0, y0, x1, y1 = weed_box
    wp = raw[y0:y1, x0:x1].reshape(-1, 3).astype(float)
    green = wp[(wp[:, 1] > wp[:, 0] + 25) & (wp[:, 1] > wp[:, 2] + 30)]
    weed = green.mean(0) if len(green) else np.array([120, 150, 60])
    weed_hi = np.clip(weed * 1.18, 0, 255)
    rng = np.random.default_rng(300 + seed)
    n = ndimage.gaussian_filter(rng.normal(0, 1, (16, 16)), 1.6, mode="wrap")     # periodic: the tile repeats seamlessly
    n = (n - n.mean()) / (n.std() + 1e-6)
    # murky and still: three close tones in soft blotches; duckweed and lilies come as objects on top,
    # so nothing small repeats from tile to tile
    lo, mid = lo * .82, mid * .84
    base = (lo + mid) / 2
    t = np.where(n[..., None] > 1.1, base * .55 + mid * .45, np.where(n[..., None] < -1.1, base * .94, base))
    # a touch more olive than the sheet's grey-green, so it reads as water under the forest's mist
    g = t.mean(axis=2, keepdims=True)
    t = (g + (t - g) * 1.6) * np.array([.98, 1.06, .9])
    return np.clip(t, 0, 255).astype(np.uint8)


def swamp():
    src = "v04_20_swamp.png"
    raw = np.asarray(load(src))[..., :3].copy()
    rgba, rows = sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    tex = R(0)
    mud1, mud2 = texture(raw, tex[0]), texture(raw, tex[1], inset=.1)
    # the plain water: its colours from the sheet (the rippled tiles' water, the duckweed of the puddles),
    # laid out anew so no ring repeats from tile to tile
    water, water2 = still_water(raw, tex[4], tex[2], 1), still_water(raw, tex[4], tex[2], 2)
    # wet mud: darker and less red than the sheet's, next to the forest's greens
    def wet(t):
        g = t.mean(axis=2, keepdims=True)
        return np.clip((g + (t - g) * .7) * .8, 0, 255)
    mud1, mud2 = quantize([wet(mud1), wet(mud2)], k=8)
    import make_tileset as mt
    rim = np.clip(mud1.astype(int) * .72, 0, 255).astype(np.uint8)
    def swamp_tile(mask):
        t = np.zeros((16, 16, 4), np.uint8)
        base = water if mask % 2 == 0 else water2
        for y in range(16):
            for x in range(16):
                d = mt.edge_dist(x, y, mask, rad=4.0)
                c = mud1[y, x] if d < 0 else rim[y, x] if d < 1.3 else base[y, x]
                t[y, x] = (*c, 255)
        return t
    ts_png = os.path.join(ASSETS, "tilesets", "ground.png")
    meta = json.load(open(os.path.join(ASSETS, "tilesets", "ground.json")))
    idx = {t["type"]: t["id"] for t in meta["tiles"] if "type" in t}
    sheet_px = np.array(Image.open(ts_png).convert("RGBA"))
    cols = sheet_px.shape[1] // 16
    def put(name, t):
        i = idx[name]
        r, c = divmod(i, cols)
        sheet_px[r * 16:(r + 1) * 16, c * 16:(c + 1) * 16] = t
    for m in range(16):
        put(f"swamp-{m}", swamp_tile(m))
    put("mud", np.dstack([mud1, np.full((16, 16), 255, np.uint8)]))
    put("mud-2", np.dstack([mud2, np.full((16, 16), 255, np.uint8)]))
    Image.fromarray(sheet_px).save(ts_png)
    items.MAN.append({"file": "tilesets/ground.png", "kind": "tiles", "source": src, "notes": "swamp-0..15, mud, mud-2 replaced"})
    tiles = [sheet_px[(idx[f"swamp-{m}"] // cols) * 16:(idx[f"swamp-{m}"] // cols + 1) * 16, (idx[f"swamp-{m}"] % cols) * 16:(idx[f"swamp-{m}"] % cols + 1) * 16] for m in (0, 5, 10, 15)]
    # walkways (for later): left-right, up-down (the same planks turned), broken, stepping stones
    walk = [piece(rgba, b, (16, 16), f"sprites/swamp/{n}.png", src, anchor="centre", line=.4) for b, n in zip(R(1), ["boardwalk-lr", "boardwalk-ud-src", "boardwalk-broken", "stepping-stones"])]
    ud = np.ascontiguousarray(np.rot90(walk[0]))
    write(ud, "sprites/swamp/boardwalk-ud.png", "sprite", src, "the left-right planks turned")
    os.remove(os.path.join(ASSETS, "sprites", "swamp", "boardwalk-ud-src.png"))
    # plants: the cattail clump (its heads were found as separate pieces), tussock, duckweed, rotten log
    r2, r3 = R(2), R(3)
    plants = [
        piece(rgba, union(*r2, r3[0]), (16, 32), "sprites/swamp/cattail-clump.png", src),
        piece(rgba, r3[1], (16, 16), "sprites/swamp/tussock.png", src),
        piece(rgba, r3[2], (16, 16), "sprites/swamp/duckweed.png", src, anchor="centre", line=.3),
        piece(rgba, r3[3], (32, 16), "sprites/swamp/log-rotten.png", src),
    ]
    r4 = R(4)
    big = [
        piece(rgba, r4[0], (64, 80), "sprites/swamp/willow-dead.png", src, k=18),
        piece(rgba, r4[1], (64, 80), "sprites/swamp/alder-black.png", src, k=18),
        piece(rgba, r4[2], (48, 96), "sprites/swamp/watchtower-drowned.png", src, k=18),
        piece(rgba, r4[3], (64, 64), "sprites/swamp/hermit-hut.png", src, k=20),
    ]
    ic = items.icon_set(rgba, R(5), ["gear.swamp-boots", "item.swamp-key"], "items", src)[0]
    unplaceholder("items/gear.swamp-boots.png")
    show([[np.dstack([t, np.full((16, 16), 255, np.uint8)]) for t in (mud1, mud2, water, water2)] + tiles, walk[:1] + [ud] + walk[2:], plants, big, ic], "swamp", scale=4)


# ================================================================= sheet 21: barriers and abandoned places
def barriers():
    src = "v04_21_barriers.png"
    rgba, rows = sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    r0, r2, r4 = R(0), R(2), R(4)
    # the thorn hedge: drawn as a long strip; one 16 px slice from its middle, 32 px tall, tiles left to right
    hedge = obj(rgba, r0[0])
    s = 26 / hedge.shape[0]
    hf = fit(hedge, s, colours="own", k=14, line=.5)[0]
    mid = hf.shape[1] // 2 - 8
    write(bottom(hf[:, mid:mid + 16], 16, 32), "sprites/codru/thorn-hedge.png", "sprite", f"{src} ({r0[0][0]},{r0[0][1]})", f"scale {s:.4f}, middle 16 px")
    cut = obj(rgba, r0[1])
    cf = fit(cut, 14 / cut.shape[0], colours="own", k=12, line=.5)[0]
    mid = cf.shape[1] // 2 - 8
    write(bottom(cf[:, max(0, mid):max(0, mid) + 16], 16, 16), "sprites/codru/thorn-cut.png", "sprite", f"{src} ({r0[1][0]},{r0[1][1]})", "middle 16 px")
    later = [
        piece(rgba, r0[2], (32, 32), "sprites/barriers/boulder.png", src),
        piece(rgba, r0[3], (32, 16), "sprites/barriers/rubble.png", src),
        piece(rgba, r0[4], (64, 48), "sprites/barriers/gate-locked.png", src, k=18),
        piece(rgba, r0[5], (64, 48), "sprites/barriers/gate-open.png", src, k=18),
    ]
    places = [
        piece(rgba, r2[0], (64, 64), "sprites/places/house-abandoned.png", src, k=20),
        piece(rgba, r2[1], (64, 64), "sprites/places/house-abandoned-night.png", src, k=20),
        piece(rgba, r2[2], (48, 48), "sprites/places/shed-ruin.png", src, k=18),
        piece(rgba, r2[3], (48, 32), "sprites/places/cart-overturned.png", src, k=16),
        piece(rgba, r2[4], (16, 16), "sprites/barriers/fence-broken.png", src),
    ]
    small = [
        piece(rgba, r4[0], (32, 48), "sprites/places/hollow-tree.png", src, k=16),
        piece(rgba, r4[1], (32, 32), "sprites/places/stone-pile.png", src),
        piece(rgba, r4[2], (16, 16), "sprites/swamp/tracks-hoof.png", src, anchor="centre", line=0),
        piece(rgba, r4[3], (16, 16), "sprites/swamp/tracks-paw.png", src, anchor="centre", line=0),
        piece(rgba, r4[4], (32, 32), "sprites/places/camp-cold.png", src),
        piece(rgba, r4[5], (16, 16), "sprites/places/bundle.png", src),
    ]
    unplaceholder(*[f"sprites/{p}.png" for p in ("codru/thorn-hedge", "codru/thorn-cut", "places/house-abandoned", "places/shed-ruin", "places/hollow-tree", "places/stone-pile", "places/camp-cold")])
    hedge_row = np.concatenate([np.asarray(Image.open(os.path.join(ASSETS, "sprites", "codru", "thorn-hedge.png")).convert("RGBA"))] * 4, 1)
    show([[hedge_row], later, places, small], "barriers", scale=4)


# ================================================================= sheet 22: the farmer with a bow
BOW_ROWS = ["bow-down", "bow-up", "bow-right", "sneak-down", "sneak-up", "sneak-right"]


def bow():
    """The bow and sneaking rows appended to the farmer's sheet, the same way as the fighting rows:
    one scale from his standing figure, his own colours plus a few for the bow, feet on the bottom."""
    import import_v03_characters as ch
    src = load("v04_22_farmer_bow.png")
    rgba = ch.clean_edges(key2(src))
    rows = components(key(src), min_area=150, merge=6)
    rows = [sorted([b for b in r if (b[3] - b[1]) > 150], key=lambda b: b[0]) for r in rows]   # the flying arrow is dropped
    assert [len(r) for r in rows] == [4] * 6, [len(r) for r in rows]
    frames = [[ch.Frame(ch.cut_box(rgba, b)) for b in r] for r in rows]
    old = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "farmer.png")).convert("RGBA"))
    meta = json.load(open(os.path.join(ASSETS, "sprites", "farmer.json")))
    walk = old[:32, :32, 3] > 0
    target = int(np.ptp(np.nonzero(walk.any(1))[0])) + 1
    # one scale for each group, from a standing frame of it (bow held low facing down; an upright
    # sneaking step facing down): Gemini drew the two groups at slightly different sizes
    scales = [target / frames[0][0].height] * 3 + [target / frames[3][1].height] * 3
    scale = scales[0]
    raw = [[ch.fit_raw(f.src, sc) for f in r] for r, sc in zip(frames, scales)]
    raw = [[(ch.demagenta_raw(c, a), a) for c, a in r] for r in raw]
    have = np.unique(old[old[..., 3] > 0][:, :3], axis=0).astype(float)
    extra = ch.char_palette([x for r in raw for x in r], 14, extra=4)
    w = np.array([.3, .59, .11]) * 3
    d = np.sqrt((((extra[:, None] - have[None]) ** 2) * w).sum(-1)).min(1)
    common._PAL = np.concatenate([have, extra[d > 18]])
    out_rows, report = [], []
    for ri, (r, rf) in enumerate(zip(raw, frames)):
        placed = []
        for ci, ((col, al), f) in enumerate(zip(r, rf)):
            o, _ = ch.red_specks(ch.to_rgba(col, al))
            ys, xs = np.nonzero(o[..., 3])
            o = o[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
            oh, ow = f.src.shape[:2]
            nh, nw = al.shape
            # centred on his feet: the bow reaches far to one side and pulls the hat's middle off
            sa = f.src[..., 3] > 128
            fc = float(np.median(np.nonzero(sa[int(oh * .85):])[1]))
            ax = int(round((fc + .5) * nw / ow - .5)) - xs.min()
            top = int(round(f.top * nh / oh)) - ys.min()
            o, ax, top, dr, dc = ch.shorten(o, ax, top)
            if dr or dc: report.append(f"{BOW_ROWS[ri]}#{ci}: bow shortened by {dr} rows/{dc} cols")
            if o.shape[1] > 32:
                cutw = o.shape[1] - 32
                left = max(0, min(cutw, ax - 16))
                o = o[:, left:left + 32]; ax -= left
                report.append(f"{BOW_ROWS[ri]}#{ci}: {cutw} px trimmed to fit 32 px")
            placed.append(ch.place_n(o, 32, 32, max(0, min(ax, 32))))
        out_rows.append((BOW_ROWS[ri], placed))
    keep = [n for n in meta["rows"] if n not in BOW_ROWS]
    base = np.concatenate([old[meta["rows"].index(n) * 32:(meta["rows"].index(n) + 1) * 32] for n in keep], 0)
    add = np.concatenate([np.concatenate(fr, 1) for _, fr in out_rows], 0)
    save(np.concatenate([base, add], 0), "sprites/farmer.png")
    meta["rows"] = keep + BOW_ROWS
    with open(os.path.join(ASSETS, "sprites", "farmer.json"), "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")
    items.MAN.append({"file": "sprites/farmer.png", "kind": "sheet", "size": [32, 32], "rows": meta["rows"],
                      "source": "v04_22_farmer_bow.png", "notes": f"bow rows at scale {scales[0]:.4f}, sneak rows at {scales[3]:.4f}; " + "; ".join(report)})
    walkrow = lambda n: [old[meta["rows"].index(n) * 32:(meta["rows"].index(n) + 1) * 32, k * 32:(k + 1) * 32] for k in range(4)]
    lines = [np.concatenate(walkrow("walk-down")[:1] + fr, 1) for _, fr in out_rows]
    board([np.concatenate(lines, 0)], os.path.join(PREVIEW, "v04s_bow.png"), scale=4)
    print("bow:", f"scales {scales[0]:.4f} / {scales[3]:.4f}", *report, sep="\n  ")


# ================================================================= sheet 23: the journal
SKETCH = (84, 56)


def ink(o):
    """A sepia sketch as ink on transparent: darkness becomes the ink's opacity, so the book's own paper
    shows through; the magenta that bled into the shading goes with the paper."""
    c = o[..., :3].astype(float)
    a = o[..., 3].astype(float) / 255
    lum = c @ np.array([.3, .59, .11])
    paper = np.percentile(lum[a > .5], 92) if (a > .5).any() else 230
    dark = np.clip((paper - lum) / (paper - 40), 0, 1) ** .85
    alpha = np.clip(dark * a * 1.25, 0, 1)
    alpha[alpha < .16] = 0
    out = np.zeros(o.shape, np.uint8)
    tone = np.clip(1 - dark, 0, 1)[..., None]
    ink_dark, ink_light = np.array([62, 40, 24]), np.array([150, 112, 76])
    out[..., :3] = (ink_dark * (1 - tone) + ink_light * tone).astype(np.uint8)
    out[..., 3] = (alpha * 255).astype(np.uint8)
    return out


def sketch(rgba, box, name, src):
    o = obj(rgba, box, pad=2)
    im = Image.fromarray(o)
    s = min(SKETCH[0] / o.shape[1], SKETCH[1] / o.shape[0])
    small = np.asarray(im.resize((max(1, round(o.shape[1] * s)), max(1, round(o.shape[0] * s))), Image.LANCZOS))
    out = np.zeros((SKETCH[1], SKETCH[0], 4), np.uint8)
    pic = ink(small)
    y0 = (SKETCH[1] - pic.shape[0]) // 2
    x0 = (SKETCH[0] - pic.shape[1]) // 2
    out[y0:y0 + pic.shape[0], x0:x0 + pic.shape[1]] = pic
    write(out, f"sprites/journal/{name}.png", "sprite", f"{src} ({box[0]},{box[1]})", f"ink at scale {s:.4f}")
    return out


def journal():
    src = "v04_23_journal.png"
    rgba, rows = sheet(src)
    R = lambda r: sorted(rows[r], key=lambda b: b[0])
    r0 = R(0)
    page = items.icon_set(rgba, [r0[1]], ["page.leaving"], "items", src)[0][0]
    for p in ("stana", "oak", "east-house", "lost", "bear"):
        write(page, f"items/page.{p}.png", "icon", src, "the same torn page as page.leaving")
    ground = [piece(rgba, union(r0[2], *R(1)), (16, 16), "sprites/journal/page-ground.png", src, anchor="centre"),
              piece(rgba, r0[3], (16, 16), "sprites/journal/page-thorn.png", src, anchor="centre")]
    r2, r3 = R(2), R(3)
    named = [
        (r2[0], "house"), (r2[1], "stana"), (r2[2], "bridge"),
        (r3[0], "bear"), (r3[1], "tower"), (r3[2], "belltower"), (r3[3], "cave"),
        ((521, 1083, 994, 1413), "iele"), ((1050, 1083, 1532, 1416), "map"), ((1580, 1080, 2060, 1416), "tracks"),
    ]
    sk = [sketch(rgba, b, n, src) for b, n in named]
    unplaceholder(*[f"items/page.{p}.png" for p in ("leaving", "stana", "oak", "east-house", "lost", "bear")],
                  *[f"sprites/journal/{n}.png" for n in ("house", "stana", "iele", "bridge", "map", "bear")])
    show([[page] + ground, sk[:5], sk[5:]], "journal", scale=4)


STEPS = {"bear": bear, "swamp": swamp, "barriers": barriers, "bow": bow, "journal": journal}

if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    for step in (sys.argv[1:] or list(STEPS)):
        STEPS[step]()
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else []
    names = {m["file"] for m in items.MAN}
    json.dump([m for m in old if m["file"] not in names] + items.MAN, open(MANIFEST, "w"), indent=1)
