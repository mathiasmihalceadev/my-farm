"""v0.4 stage 1 assets: weapons, combat interface, wasps, the viper and the farmer's fighting rows.

Run from this folder:  python3 import_v04_combat.py [weapons|ui|wasps|viper|farmer ...]
Sources (source/): v04_14_farmer_fight.png, v04_15_weapons.png, v04_16_wasps.png, v04_17_viper.png,
                   v04_18_combat_ui.png (Gemini sheets on magenta, see "Prompturi Gemini – v0.4").
Writes (public/assets/):
  items/weapon.*.png, items/pickup.heart.png, items/product.{wasp-paper,viper-skin,venom}.png   16x16 icons
  sprites/weapons/{stone,arrow}.png                                   things in flight
  sprites/enemy/wasp.png + .json (14x14 frames: fly, sting)           sprites/enemy/wasp-nest.png (16x24)
  sprites/enemy/viper.png + .json (40x20 frames)                      ui/hearts.png (5 x 12x11),
  ui/status.png (5 x 12x12), ui/boss-bar.png (48x16), ui/boss-fill.png (2 x 8x8), sprites/fx/{hit,dust,poison}.png
  sprites/farmer.png + farmer.json: the fighting rows appended (sword, club, roll, sling, hurt)
Previews in preview/v04_*.png, manifest in manifests/v04_combat.json.

Same pipeline as the v0.3 importers (import_v03_items for icons and pieces, import_v03_animals for
animal sheets, import_v03_characters for the farmer): soft magenta key, demagenta on the edge, one
scale per row or animal, block "mode" resample, colours snapped or quantized, selective outline.
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

import common
from common import ASSETS, HERE, load, key, components, crop, board, save
import import_v03_items as items
from import_v03_items import fit, centred, bottom, trim, prep, region, row_scale, write, keep_big
from import_characters import key2

PREVIEW = os.path.join(HERE, "preview")
MANIFEST = os.path.join(HERE, "manifests", "v04_combat.json")


def sheet(name, min_area=150, merge=6):
    src = load(name)
    return key2(src), components(key(src), min_area=min_area, merge=merge)


def strip(frames, W, H, anchor="bottom"):
    cells = [(bottom(f, W, H) if anchor == "bottom" else centred(f, W, H)) for f in frames]
    return np.concatenate(cells, 1)


def show(objs, name, scale=6):
    items.preview(objs, name, scale=scale)
    os.replace(os.path.join(PREVIEW, f"v03_items_{name}.png"), os.path.join(PREVIEW, f"v04_{name}.png"))


# ================================================================= sheet 15: weapons and ammunition
def weapons():
    rgba, rows = sheet("v04_15_weapons.png")
    names = ["weapon.club", "weapon.sword-copper", "weapon.sword-iron", "weapon.mace", "weapon.sling", "weapon.bow", "item.arrow", "item.stone-pouch"]
    icons, s = items.icon_set(rgba, rows[0], names, "items", "v04_15_weapons.png")
    # in flight: a pebble (6x6) and an arrow (16x5), at the scale of the icons' row
    stone = prep(keep_big(region(rgba, (700, 660, 830, 790)), .3))
    st, _ = fit(stone, size=(6, 6), line=.5)
    arrow = prep(region(rgba, (975, 690, 1235, 760)))
    ar, _ = fit(arrow, size=(16, 5), line=.4)
    write(centred(st, 6, 6), "sprites/weapons/stone.png", "sprite", "v04_15_weapons.png row 2")
    write(centred(ar, 16, 5), "sprites/weapons/arrow.png", "sprite", "v04_15_weapons.png row 2")
    # hearts: the one lying on the ground (a pickup), a fragment and a container (later)
    hearts = items.icon_set(rgba, rows[-1], ["pickup.heart", "pickup.heart-piece", "item.heart-container"], "items", "v04_15_weapons.png", fill=12, cap=15)[0]
    show([icons, [centred(st, 16, 16), centred(ar, 16, 16)] + hearts], "weapons")


# ================================================================= sheet 18: combat interface
def ui():
    rgba, rows = sheet("v04_18_combat_ui.png")
    hearts = [prep(crop(rgba, b, pad=4)) for b in rows[0]]
    s = min(11 / max(o.shape[0] for o in hearts), 12 / max(o.shape[1] for o in hearts))
    hf = [centred(fit(o, s, colours="own", k=10, line=.6)[0], 12, 11) for o in hearts]
    write(np.concatenate(hf, 1), "ui/hearts.png", "ui", "v04_18_combat_ui.png row 1", "full, half, empty, flash, golden", frames=5)
    st = [prep(crop(rgba, b, pad=4)) for b in rows[1]]
    s = 12 / max(max(o.shape[:2]) for o in st)
    sf = [centred(fit(o, s, colours="own", k=12, line=.5)[0], 12, 12) for o in st]
    write(np.concatenate(sf, 1), "ui/status.png", "ui", "v04_18_combat_ui.png row 2", "poisoned, blessed, slowed, well fed, garlic", frames=5)
    bar = prep(region(rgba, (80, 720, 860, 1010)))
    bf, _ = fit(bar, sx=48 / bar.shape[1], sy=16 / bar.shape[0], colours="own", k=12, line=0)
    write(bf, "ui/boss-bar.png", "ui", "v04_18_combat_ui.png row 3", "9-slice, corners 8x8")
    fills = [prep(region(rgba, b)) for b in ((930, 810, 1100, 910), (1165, 810, 1330, 910))]
    ff = [fit(o, sx=8 / o.shape[1], sy=8 / o.shape[0], colours="own", k=6, line=0)[0] for o in fills]
    write(np.concatenate(ff, 1), "ui/boss-fill.png", "ui", "v04_18_combat_ui.png row 3", "red, ochre", frames=2)
    # effects (loose specks: cut by region, keep everything)
    fx = {}
    for nm, boxes, W, H in (("hit", [(130, 1110, 280, 1310), (390, 1110, 620, 1350), (680, 1110, 920, 1350)], 16, 16),
                            ("dust", [(1020, 1140, 1230, 1330), (1290, 1110, 1570, 1350), (1590, 1100, 1870, 1360)], 16, 16),
                            ("poison", [(1920, 1180, 2070, 1360), (2130, 1170, 2300, 1350), (2340, 1110, 2500, 1340)], 8, 16)):
        objs = [prep(region(rgba, b)) for b in boxes]
        s = min(min(W / o.shape[1], H / o.shape[0]) for o in objs)
        fr = [centred(fit(o, s, colours="own", k=8, line=0, cut=.25)[0], W, H) for o in objs]
        fx[nm] = np.concatenate(fr, 1)
        write(fx[nm], f"sprites/fx/{nm}.png", "sprite", "v04_18_combat_ui.png row 4", frames=3)
    show([hf + sf, [bf] + ff, [fx["hit"], fx["dust"], fx["poison"]]], "combat_ui")


def dark_reds(f):
    c = f[..., :3].astype(int)
    red = (f[..., 3] > 0) & (c[..., 0] > c[..., 1] + 50) & (c[..., 0] > c[..., 2] + 30) & (c[..., 1] < 120)
    out = f.copy()
    out[red, :3] = common.OUTLINE
    return out


# ================================================================= sheet 16: wasps
def wasps():
    rgba, rows = sheet("v04_16_wasps.png")
    nests = [prep(crop(rgba, b, pad=4)) for b in rows[0]]
    s = min(24 / max(o.shape[0] for o in nests[:3]), 16 / max(o.shape[1] for o in nests[:3]), 16 / nests[3].shape[1])
    nf = [fit(o, s, colours="own", k=14)[0] for o in nests]
    write(bottom(nf[0], 16, 24), "sprites/enemy/wasp-nest.png", "sprite", "v04_16_wasps.png #0.0", f"scale {s:.4f}")
    write(strip(nf[1:3], 16, 24), "sprites/enemy/wasp-nest-angry.png", "sprite", "v04_16_wasps.png #0.1-2", frames=2)
    write(bottom(nf[3], 16, 16), "sprites/enemy/wasp-nest-broken.png", "sprite", "v04_16_wasps.png #0.3")
    singles = [prep(crop(rgba, b, pad=4)) for b in sorted(rows[1], key=lambda b: b[0])[:4]]
    # the shared palette keeps the yellow stripes at this size; orange legs that snap to red become dark
    s = 14 / max(max(o.shape[:2]) for o in singles)
    wf = [centred(dark_reds(fit(o, s, colours="palette", line=.3, cut=.3)[0]), 14, 14) for o in singles]
    fly, sting = wf[:2], wf[2:]
    sheet_px = np.concatenate([np.concatenate(fly + fly, 1), np.concatenate(sting + sting, 1)], 0)
    write(sheet_px, "sprites/enemy/wasp.png", "sheet", "v04_16_wasps.png row 2", f"scale {s:.4f}; rows fly, sting")
    with open(os.path.join(ASSETS, "sprites", "enemy", "wasp.json"), "w") as fh:
        json.dump({"frame": [14, 14], "mirrorLeft": True, "rows": ["fly", "sting"]}, fh); fh.write("\n")
    ic = items.icon_set(rgba, rows[2], ["product.wasp-paper", "product.dead-wasp"], "items", "v04_16_wasps.png")[0]
    show([nf, wf, ic], "wasps")


# ================================================================= sheet 17: viper
def viper():
    rgba, rows = sheet("v04_17_viper.png")
    objs = [[prep(crop(rgba, b, pad=4)) for b in r] for r in rows[:5]]
    W, H = 40, 20
    s = 38 / max(o.shape[1] for o in objs[1])          # the slithering body fills the frame's width
    fr = [[fit(o, s, colours="own", k=14, line=.6)[0] for o in r] for r in objs]
    for r in fr:
        for i, f in enumerate(r):
            if f.shape[1] > W or f.shape[0] > H:
                r[i] = trim(np.asarray(Image.fromarray(f).resize((min(W, f.shape[1]), min(H, f.shape[0])), Image.NEAREST)))
    cell = lambda f: bottom(f, W, H)
    fill4 = lambda fs: (fs * 4)[:4] if len(fs) < 4 else fs
    rows_out = [
        ("idle-down", [fr[0][0]]), ("idle-up", [fr[0][1]]), ("idle-right", [fr[0][2], fr[0][2], fr[0][3], fr[0][4]]),
        ("slither-right", fr[1]), ("coil-right", [fr[2][0], fr[2][3]]), ("strike-right", [fr[2][1], fr[2][2]]),
        ("strike-down", fr[3]), ("hit", [fr[4][0]]), ("dead", [fr[4][1]]),
    ]
    img = np.concatenate([np.concatenate([cell(f) for f in fill4(fs)], 1) for _, fs in rows_out], 0)
    write(img, "sprites/enemy/viper.png", "sheet", "v04_17_viper.png", f"scale {s:.4f}, 40x20 frames")
    with open(os.path.join(ASSETS, "sprites", "enemy", "viper.json"), "w") as fh:
        json.dump({"frame": [W, H], "mirrorLeft": True, "rows": [n for n, _ in rows_out]}, fh); fh.write("\n")
    ic = items.icon_set(rgba, rows[5], ["product.viper-skin", "product.venom"], "items", "v04_17_viper.png")[0]
    show([[cell(f) for f in r] for r in fr] + [ic], "viper")


STEPS = {"weapons": weapons, "ui": ui, "wasps": wasps, "viper": viper}


# ================================================================= sheet 14: the farmer fighting
FARMER_ROWS = ["sword-down", "sword-up", "sword-right", "club-down", "club-up", "club-right",
               "roll-down", "roll-up", "roll-right", "sling", "hurt"]


def farmer():
    """The fighting rows, appended to sprites/farmer.png: one scale from the standing figure (hat crown
    to feet, weapons excluded) so he is exactly as tall as in his walking rows, colours from his own
    sheet plus a few for the blades, upright frames centred on the hat crown, curled and lying ones
    on their middle, feet on the bottom row."""
    import import_v03_characters as ch
    from common import snap, add_outline, OUTLINE
    src = load("v04_14_farmer_fight.png")
    rgba = ch.clean_edges(key2(src))
    rows = components(key(src), min_area=150, merge=6)
    assert [len(r) for r in rows] == [4] * 9 + [6, 4], [len(r) for r in rows]
    frames = [[ch.Frame(ch.cut_box(rgba, b)) for b in r] for r in rows]
    old = np.asarray(Image.open(os.path.join(ASSETS, "sprites", "farmer.png")).convert("RGBA"))
    meta = json.load(open(os.path.join(ASSETS, "sprites", "farmer.json")))
    walk = old[:32, :32, 3] > 0
    target = int(np.ptp(np.nonzero(walk.any(1))[0])) + 1            # his standing height in the game
    ref = frames[0][3]                                            # ready stance, facing down
    scale = target / ref.height
    raw = [[ch.fit_raw(f.src, scale) for f in r] for r in frames]
    raw = [[(ch.demagenta_raw(c, a), a) for c, a in r] for r in raw]
    # his palette: the colours of the existing sheet, plus a few for steel, club wood and the sling
    have = np.unique(old[old[..., 3] > 0][:, :3], axis=0).astype(float)
    extra = ch.char_palette([x for r in raw for x in r], 14, extra=4)
    w = np.array([.3, .59, .11]) * 3
    d = np.sqrt((((extra[:, None] - have[None]) ** 2) * w).sum(-1)).min(1)
    common._PAL = np.concatenate([have, extra[d > 18]])
    out_rows, report = [], []
    for ri, (r, rf) in enumerate(zip(raw, frames)):
        name = FARMER_ROWS[ri]
        placed = []
        for ci, ((col, al), f) in enumerate(zip(r, rf)):
            obj, _ = ch.red_specks(ch.to_rgba(col, al))
            ys, xs = np.nonzero(obj[..., 3])
            obj = obj[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
            oh, ow = f.src.shape[:2]
            nh, nw = al.shape
            curled = name.startswith("roll") and ci in (1, 2) or (name == "hurt" and ci == 3)
            if curled:
                a = obj[..., 3] > 0
                ax = int(round(np.nonzero(a)[1].mean()))
            else:
                # the hat crown, unless a weapon held high was taken for it: then the middle of the feet
                sa = f.src[..., 3] > 128
                feet = np.nonzero(sa[int(oh * .85):].any(0))[0]
                fc = float(np.median(np.nonzero(sa[int(oh * .85):])[1])) if len(feet) else f.cx
                cx = f.cx if abs(f.cx - fc) <= .16 * f.height else fc
                if cx != f.cx: report.append(f"{name}#{ci}: centred on the feet (hat not found)")
                ax = int(round((cx + .5) * nw / ow - .5)) - xs.min()
            top = int(round(f.top * nh / oh)) - ys.min()
            obj, ax, top, dr, dc = ch.shorten(obj, ax, top)
            if dr or dc: report.append(f"{name}#{ci}: weapon tip shortened by {dr} rows/{dc} cols")
            if obj.shape[1] > 32:                                      # lying down: centre the body, keep inside
                cut = obj.shape[1] - 32
                obj = obj[:, cut // 2: cut // 2 + 32]; ax = 16
                report.append(f"{name}#{ci}: {cut} px trimmed at the ends to fit 32 px")
            placed.append(ch.place_n(obj, 32, 32, max(0, min(ax, 32))))
        if name == "sling":
            for k, d in enumerate(("down", "up", "right")):
                pull, rel = placed[2 * k], placed[2 * k + 1]
                out_rows.append((f"sling-{d}", [pull, pull, rel, rel]))
        else:
            out_rows.append((name, placed))
    # the copper sword: the same swings with the steel recoloured (cool light greys -> a copper ramp)
    for name, fr in list(out_rows):
        if name.startswith("sword-"):
            out_rows.append(("swordc-" + name.split("-")[1], [copper(f) for f in fr]))
    # replace earlier fighting rows if the script runs again
    keep = [n for n in meta["rows"] if n not in {n for n, _ in out_rows}]
    base = np.concatenate([old[meta["rows"].index(n) * 32:(meta["rows"].index(n) + 1) * 32] for n in keep], 0)
    add = np.concatenate([np.concatenate(fr, 1) for _, fr in out_rows], 0)
    sheet_px = np.concatenate([base, add], 0)
    save(sheet_px, "sprites/farmer.png")
    meta["rows"] = keep + [n for n, _ in out_rows]
    with open(os.path.join(ASSETS, "sprites", "farmer.json"), "w") as fh:
        json.dump(meta, fh, indent=2); fh.write("\n")
    items.MAN.append({"file": "sprites/farmer.png", "kind": "sheet", "size": [32, 32], "rows": meta["rows"],
                      "source": "v04_14_farmer_fight.png", "notes": f"fighting rows at scale {scale:.4f} (figure {target} px); " + "; ".join(report)})
    lines = [np.concatenate([old[:32, :32]] + fr, 1) for _, fr in out_rows]
    board([np.concatenate(lines, 0)], os.path.join(PREVIEW, "v04_farmer.png"), scale=4)
    print("farmer:", f"scale {scale:.4f}", *report, sep="\n  ")


def copper(f):
    c = f[..., :3].astype(int)
    lum = c @ np.array([.3, .59, .11])
    steel = (f[..., 3] > 0) & (c[..., 2] >= c[..., 0] - 4) & (np.ptp(c, axis=-1) < 48) & (lum > 95)
    ramp = np.array([[122, 62, 30], [184, 105, 58], [224, 153, 92], [244, 192, 138]])
    k = np.clip(((lum - 95) / 150 * 4).astype(int), 0, 3)
    out = f.copy()
    out[steel, :3] = ramp[k[steel]]
    return out


STEPS["farmer"] = farmer

if __name__ == "__main__":
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    for step in (sys.argv[1:] or list(STEPS)):
        STEPS[step]()
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else []
    files = {e["file"] for e in items.MAN}
    with open(MANIFEST, "w") as fh:
        json.dump([e for e in old if e["file"] not in files] + items.MAN, fh, indent=1); fh.write("\n")
    print("done")
