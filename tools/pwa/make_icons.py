"""Home-screen icons from the title art: the farmhouse at dusk, cropped square, scaled 3x by whole pixels.

Run from the repo root: python3 tools/pwa/make_icons.py
"""
from PIL import Image

SRC = 'public/assets/ui/title.png'
BOX = (8, 72, 178, 242)  # 170 x 170 around the house and the path

art = Image.open(SRC).convert('RGB').crop(BOX)
big = art.resize((art.width * 3, art.height * 3), Image.NEAREST).resize((512, 512), Image.NEAREST)
big.save('pwa/icon-512.png')
for size, name in ((192, 'icon-192.png'), (180, 'apple-touch-icon.png')):
    big.resize((size, size), Image.LANCZOS).save(f'pwa/{name}')
# maskable: the art shrunk into the safe circle on the title's sky colour
mask = Image.new('RGB', (512, 512), art.getpixel((85, 4)))
mask.paste(big.resize((410, 410), Image.LANCZOS), (51, 51))
mask.save('pwa/icon-maskable-512.png')
