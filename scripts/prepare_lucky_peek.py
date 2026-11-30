"""Pack Lucky's four fixed-size peek expressions with the original sprite origin."""
from pathlib import Path
from PIL import Image
import numpy as np
from scipy.ndimage import label

root = Path(__file__).resolve().parents[1]
source = Image.open(root / 'art-source/coordinated/lucky-peek.png').convert('RGBA')
packed = Image.new('RGBA', (160, 40))
for index in range(4):
    cell = source.crop((round(index * source.width / 4), 0, round((index + 1) * source.width / 4), source.height))
    components, _ = label(np.asarray(cell.getchannel('A')) >= 180)
    count = np.bincount(components.ravel())
    count[0] = 0
    cell.putalpha(Image.fromarray(((components == count.argmax()) * 255).astype(np.uint8)))
    cell = cell.crop(cell.getbbox())
    height = round(cell.height * 22 / cell.width)
    cell = cell.resize((22, height), Image.Resampling.NEAREST)
    packed.alpha_composite(cell, (40 * index + 9, 32 - height))
packed.save(root / 'src/assets/coordinated/lucky-peek.png', optimize=True)
