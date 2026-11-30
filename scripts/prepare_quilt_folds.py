"""Rasterize the approved quilt into repeatable, nearest-neighbor flipbook frames."""
from pathlib import Path
from math import sin, pi
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'src/assets/bed'
FRAMES = 16
WIDTH, HEIGHT = 51, 62


def pack(name, frames):
    width, height = frames[0].size
    sheet = Image.new('RGBA', (width * 8, height * ((len(frames) + 7) // 8)))
    for index, frame in enumerate(frames):
        sheet.paste(frame, (index % 8 * width, index // 8 * height))
    sheet.save(ASSETS / name, optimize=True)


def tone(pixel, factor):
    return tuple(min(255, round(value * factor)) for value in pixel[:3]) + (pixel[3],)


def half_frame(source, amount, facing):
    if amount == 0:
        return source
    result = Image.new('RGBA', source.size)
    for x in range(WIDTH):
        across = x / (WIDTH - 1)
        if facing == 'mendu':
            across = 1 - across
        # Pull the outside corner first. The seam and foot of the quilt stay put.
        pull = amount * (1 - across) ** .72
        crease = round(36 * pull + 3 * sin(across * 15) * pull)
        lip = round(15 * pull)
        for y in range(HEIGHT):
            if y < crease - lip:
                if y >= crease - lip - 4 and crease > 4:
                    result.putpixel((x, y), (85, 50, 25, (y - crease + lip + 5) * 11))
                continue
            if y < crease + lip and lip > 0:
                # Reverse the weave on the turnover, showing the lighter lining.
                sample = source.getpixel((x, max(0, min(HEIGHT - 1, crease + lip - y))))
                warm = (round(sample[0] * .30 + 152), round(sample[1] * .30 + 124),
                        round(sample[2] * .30 + 88), sample[3])
                depth = (y - crease + lip) / (2 * lip)
                factor = .83 + .23 * sin(depth * pi) + .075 * sin(x * .8 + depth * 4)
                if y == crease - lip:
                    factor *= .80
                result.putpixel((x, y), tone(warm, factor))
                continue
            # The already stationary fabric beneath the folded portion.
            factor = .70 + .30 * min(1, max(0, (y - crease - lip) / 7))
            result.putpixel((x, y), tone(source.getpixel((x, y)), factor))
    return result


base = Image.new('RGBA', (102, HEIGHT))
for i, role in enumerate(('mashuo', 'mendu')):
    source = Image.open(ASSETS / f'quilt-{role}.png').convert('RGBA')
    base.paste(source, (i * WIDTH, 0))
    pack(f'fold-{role}.png', [half_frame(source, n / (FRAMES - 1), role) for n in range(FRAMES)])

# Curl the short span between the two pillows. The lower seam and both
# outside edges stay anchored to the original patterned quilt.
def opening_frame(source, amount):
    result = Image.new('RGBA', (102, 74))
    result.paste(source, (0, 12))
    for x in range(source.width):
        across = (x - 50.5) / 17
        if abs(across) >= 1:
            continue
        rise = amount * (1 - across ** 2) ** 2
        lift = round(11 * rise)
        if lift == 0:
            continue
        for y in range(-lift, lift + 6):
            if y < 3:
                # Reverse the direction of the warm, lighter backing weave.
                sample = source.getpixel((x, min(13, 3 - y)))
                lining = (round(131 + .40 * sample[0]), round(94 + .46 * sample[1]),
                          round(63 + .50 * sample[2]), sample[3])
                span = (y + lift) / (lift + 3)
                light = .79 + .24 * sin(pi * span)
                if y == 2:
                    light *= .76
                result.putpixel((x, y + 12), tone(lining, light))
            else:
                falloff = max(0, 1 - (y - 3) / (lift + 3))
                result.putpixel((x, y + 12), tone(source.getpixel((x, y)), 1 - .28 * rise * falloff ** 2))
    return result


pack('fold-opening.png', [opening_frame(base, n / (FRAMES - 1)) for n in range(FRAMES)])
