"""v0.4 stage 1 item icons not on any Gemini sheet: boar tusk, boar meat and roast boar (16x16).

The tusk and the meat are drawn from pixel maps in the palette of the other item icons;
the roast boar is the roast icon (dish.roast) browned, with an apple in the boar's mouth.

Usage: python3 tools/art/draw_v04_icons.py   (writes into public/assets/items)
"""
import os
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ITEMS = os.path.join(HERE, "..", "..", "public", "assets", "items")

PAL = {
    "O": (54, 28, 20), "R": (104, 26, 30), "r": (150, 44, 44), "p": (198, 92, 86), "q": (226, 140, 124),
    "f": (240, 210, 184), "B": (238, 230, 206), "b": (190, 176, 146),
    "W": (240, 232, 204), "w": (204, 188, 148), "v": (160, 140, 100), "y": (112, 84, 56),
}

MEAT = """
................
...........OO...
..........OBBO..
.........OBBbO..
.........OBbO...
......OOOObO....
....OORrrOO.....
...ORrrppqfO....
..ORrrppqqfO....
..ORrppqqqfO....
..ORrrppqqfO....
..ORRrrppffO....
...ORRrrpfO.....
....OORRRO......
......OOO.......
................
"""

TUSK = """
................
............OO..
...........OWO..
...........OWwO.
..........OWWwO.
..........OWWwO.
.........OWWwvO.
........OWWwvO..
.......OWWwwvO..
.....OOWWwwvO...
...OOyWWwwvO....
..OyyyvwvOO.....
..OyyyyOO.......
...OOOO.........
................
................
"""


def draw(art):
    rows = [r for r in art.strip("\n").split("\n")]
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch in PAL:
                im.putpixel((x, y), PAL[ch] + (255,))
    return im


def roast_boar():
    im = Image.open(os.path.join(ITEMS, "dish.roast.png")).convert("RGBA")
    brown = {(202, 115, 96): (176, 96, 50), (194, 102, 85): (150, 76, 40), (243, 185, 157): (226, 160, 96),
             (211, 133, 109): (190, 112, 62), (127, 47, 35): (110, 52, 28), (81, 15, 20): (70, 34, 20)}
    px = im.load()
    for y in range(16):
        for x in range(16):
            c = px[x, y]
            if c[3] and c[:3] in brown:
                px[x, y] = brown[c[:3]] + (255,)
    # a little red apple on top
    for (x, y), c in {(7, 1): "O", (8, 1): "O", (6, 2): "O", (7, 2): (200, 50, 40), (8, 2): (230, 90, 70), (9, 2): "O",
                      (6, 3): "O", (7, 3): (170, 36, 32), (8, 3): (200, 50, 40), (9, 3): "O", (8, 0): (90, 120, 50)}.items():
        px[x, y] = (PAL[c] if isinstance(c, str) else c) + (255,)
    return im


if __name__ == "__main__":
    draw(MEAT).save(os.path.join(ITEMS, "food.boar-meat.png"))
    draw(TUSK).save(os.path.join(ITEMS, "product.boar-tusk.png"))
    roast_boar().save(os.path.join(ITEMS, "dish.roast-boar.png"))
    print("food.boar-meat product.boar-tusk dish.roast-boar")
