"""Opening story illustrations v0.4 (Gemini): panels 1-4 of the intro (onboarding.json).

Like the title background: the sources are drawn on a grid of about 5 px, so a centre crop to 16:9,
a light unsharp mask and a box resample to 512x288 keep their pixels whole. No palette snap (it bands skies).
Panel 5 is the farmer arriving at the farm (added 2026-12-23).
"""
import os
from PIL import Image, ImageFilter
from common import SRC, ASSETS

SOURCES = [
    ("intro1_village_night.jpg", "intro-1.png"),
    ("intro2_village_dawn.jpg", "intro-2.png"),
    ("intro3_grandfather_leaves.jpg", "intro-3.png"),
    ("intro4_letter_table.jpg", "intro-4.png"),
    ("intro5_arrival.jpg", "intro-5.png"),
]

out_dir = os.path.join(ASSETS, "ui", "intro")
os.makedirs(out_dir, exist_ok=True)
for src, out in SOURCES:
    im = Image.open(os.path.join(SRC, src)).convert("RGB")
    w, h = im.size
    if w * 9 > h * 16:
        tw = round(h * 16 / 9)
        im = im.crop(((w - tw) // 2, 0, (w - tw) // 2 + tw, h))
    else:
        th = round(w * 9 / 16)
        im = im.crop((0, (h - th) // 2, w, (h - th) // 2 + th))
    im = im.filter(ImageFilter.UnsharpMask(radius=1.5, percent=60, threshold=2))
    small = im.resize((512, 288), Image.BOX)
    small.save(os.path.join(out_dir, out))
    print("ok", out, small.size)
