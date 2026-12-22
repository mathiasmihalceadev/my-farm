"""Title background v0.4 (Gemini): the farm at dusk, the forest and the village bell tower far off.

The source is drawn on a grid of about 5 px, so a box resample to 512x288 keeps its pixels whole;
a light unsharp mask first keeps outlines crisp. The palette snap is left out: it would band the sky.
"""
import os
from PIL import Image, ImageFilter
from common import SRC, ASSETS

im = Image.open(os.path.join(SRC, "title_v04.jpg")).convert("RGB")
w, h = im.size
th = round(w * 9 / 16)
im = im.crop((0, (h - th) // 2, w, (h - th) // 2 + th)).filter(ImageFilter.UnsharpMask(radius=1.5, percent=60, threshold=2))
small = im.resize((512, 288), Image.BOX)
small.save(os.path.join(ASSETS, "ui", "title.png"))
print("ok", small.size)
