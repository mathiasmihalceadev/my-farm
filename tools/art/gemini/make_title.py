"""Title background from the Gemini farm image: crop away its drawn UI, resample to 512x288, snap to the palette."""
import numpy as np
from PIL import Image, ImageFilter
from common import SRC, ASSETS, snap
import os

im = Image.open(os.path.join(SRC, "farm_mockup.jpg")).convert("RGB")
# the mock UI sits in the top-right corner and along the bottom: keep a 16:9 window without it
box = (0, 0, 1104, 621)
im = im.crop(box).filter(ImageFilter.UnsharpMask(radius=1.2, percent=50, threshold=2))
small = np.asarray(im.resize((512, 288), Image.BOX))
out = snap(small)
Image.fromarray(out, "RGB").save(os.path.join(ASSETS, "ui", "title.png"))
print("ok")
