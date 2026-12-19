"""Market cart from source/cart.jpg (front and side views on magenta). The game uses the side view:
body over a 4x2-tile footprint, wheels on the ground, the pull handle reaching one tile further left.
Writes sprites/cart.png (96x84, anchor bottom-centre; see object.cart collision in objects.json).
Usage: python3 import_cart.py (after import_buildings.py, which wrote the older diagonal cart)."""
import os
import numpy as np
from common import load, key, components, crop, fit, place, save, board

SHEET = "cart.jpg"
W, H = 96, 84

rgba = key(load(SHEET))
boxes = [b for row in components(rgba, min_area=2000, merge=6) for b in row]
side = max(boxes, key=lambda b: (b[0] + b[2]) / 2)  # the right-hand object is the side view
obj = crop(rgba, side)
sprite = fit(obj, w=W, h=H)
out = place(sprite, W, H)
save(out, "sprites/cart.png")
board([out], os.path.join(os.path.dirname(__file__), "preview", "cart.png"), scale=6)
print("cart", sprite.shape[1], "x", sprite.shape[0], "from", side)
