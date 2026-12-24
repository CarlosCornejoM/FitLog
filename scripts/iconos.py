"""Iconos PNG de la PWA (requiere Pillow)."""
from pathlib import Path
from PIL import Image, ImageDraw
pub = Path(__file__).resolve().parents[1] / 'public'
def draw(size, scale, radius):
    S = size * 4; im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im); d.rounded_rectangle((0, 0, S - 1, S - 1), radius * S, fill='#0b0b0d')
    k, o, w = S / 108 * scale, S * (1 - scale) / 2, 6
    for a, b, c, e in ((42, 54, 66, 54), (36, 42, 36, 66), (72, 42, 72, 66), (28, 48, 28, 60), (80, 48, 80, 60)):
        d.rounded_rectangle((o + (a - w / 2) * k, o + (b - w / 2) * k, o + (c + w / 2) * k, o + (e + w / 2) * k), w / 2 * k, fill='#7ee2b8')
    return im.resize((size, size), Image.LANCZOS)
draw(192, 1.15, .22).save(pub / 'icono-192.png'); draw(512, 1.15, .22).save(pub / 'icono-512.png'); draw(512, 1, 0).convert('RGB').save(pub / 'icono-maskable.png')
