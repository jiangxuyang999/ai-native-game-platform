"""Prepare the checked-in game art from the matching local BBLabu receipts (Pillow).

No network requests. Source sheets and operational receipts are intentionally not shipped.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'apps/web/src/play/art'
LOCAL = ROOT / '.local'
SOURCE = {
    'deck': ('art-batch-04/lunar-service-deck', '827463c28bfec4d12bbb527c25b82eab5c6a561117fb97d40b1ef12dfc88e3fd'),
    'pilot': ('art-batch-05/lunar-runner-poses', '8ca87f1cc2981756cd81966211f5a023fee4632564f28a026dc291bc0bd37e35'),
    'mechs': ('art-batch-06/moon-quarantine-roster', 'b151818ce55006a56cff33a3be9465069cbf88a5f57bd8087929d6de18b88fcf'),
    'sail': ('art-batch-07/mist-harbor-shipyard-atlas', 'cefa4a08f14b1c7e0d152f090c0eb893c924cb929ce35e77e6abdb40a3aa6a8a'),
    'grid': ('art-batch-08/storm-rail-turret-atlas', '4f85d395f75faf3defbff006c7713b2a5d07a0646fca36cfcc808d114fcbd1da'),
    'props': ('art-batch-09/dead-letter-props', '1000b95c5ad0ece22da0ceef2bd48d6368344be889ecbc4e58a1e8e9b9b7a1c0'),
}

def source(name: str) -> Image.Image:
    folder, expected = SOURCE[name]
    base = LOCAL / folder
    receipts = list(base.glob('*.receipt.json'))
    if len(receipts) != 1:
        raise ValueError(f'Expected exactly one source receipt for {name}')
    receipt = json.loads(receipts[0].read_text(encoding='utf-8'))
    image = base / Path(receipt['path']).name
    if (receipt['status'], receipt['model'], receipt['sha256']) != ('generated', 'gpt-image-2.6', expected):
        raise ValueError(f'Unrecognized image provenance for {name}')
    if hashlib.sha256(image.read_bytes()).hexdigest() != expected:
        raise ValueError(f'Bad source digest for {name}')
    with Image.open(image) as art:
        if art.size != (receipt['width'], receipt['height']) or art.width * art.height > 4096**2:
            raise ValueError(f'Unexpected source dimensions for {name}')
        return art.convert('RGB')


def keyed(image: Image.Image, region: tuple[int, int, int, int], key: str) -> Image.Image:
    out = image.crop(region).convert('RGBA')
    pix = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, _ = pix[x, y]
            spill = g - max(r, b) if key == 'green' else min(r, b) - g
            if spill >= 79:
                pix[x, y] = (0, 0, 0, 0)
            elif spill > 28:
                a = round(255 * (79 - spill) / 51)
                if key == 'green':
                    g = min(g, max(r, b) + 15)
                else:
                    r = min(r, g + 30)
                    b = min(b, g + 30)
                pix[x, y] = (r, g, b, a)
    bounds = out.getbbox()
    if not bounds or bounds[0] < 1 or bounds[1] < 1 or bounds[2] >= out.width or bounds[3] >= out.height:
        raise ValueError(f'Cutout touches a crop edge or is empty: {region} {bounds}')
    return out


def quadrants(side: int) -> list[tuple[int, int, int, int]]:
    mid = side // 2
    return [(0, 0, mid, mid), (mid, 0, side, mid), (0, mid, mid, side), (mid, mid, side, side)]


def cell(frame: Image.Image, size: int, inset: int, turn: bool = False, fixed: bool = False) -> Image.Image:
    if not fixed:
        frame = frame.crop(frame.getbbox())
    if turn:
        frame = frame.transpose(Image.Transpose.ROTATE_180)
    frame.thumbnail((size - 2 * inset, size - 2 * inset), Image.Resampling.LANCZOS)
    tile = Image.new('RGBA', (size, size))
    tile.paste(frame, ((size - frame.width) // 2, (size - frame.height) // 2))
    return tile


def atlas(name: str, tiles: list[Image.Image], columns: int) -> None:
    size = tiles[0].width
    out = Image.new('RGBA', (columns * size, ((len(tiles) + columns - 1) // columns) * size))
    for i, tile in enumerate(tiles):
        out.paste(tile, ((i % columns) * size, (i // columns) * size))
    out.save(OUT / name, format='WEBP', lossless=True, method=6)
    print(f'{name}: {out.width}x{out.height}, {len(tiles)} sprites')


def main() -> None:
    OUT.mkdir(exist_ok=True)
    source('deck').resize((960, 560), Image.Resampling.LANCZOS).save(OUT / 'lunar-deck.webp', quality=84, method=6)
    pilot, mechs = source('pilot'), source('mechs')
    # Keep one common pose pivot and scale throughout the walk animation.
    pose_origins = [(315, 290), (942, 290), (315, 920), (942, 920)]
    poses = [cell(keyed(pilot, (x-205, y-205, x+205, y+205), 'magenta'), 96, 1, fixed=True) for x, y in pose_origins]
    # The model's boss is wider than its nominal grid cell. Cut its actual bounds.
    regions = [(40, 28, 490, 460), (541, 16, 999, 476), (1050, 19, 1512, 472),
               (10, 533, 498, 960), (498, 522, 1132, 961), (1192, 593, 1475, 862)]
    units = [cell(keyed(mechs, rect, 'green'), 96, 4, turn=i in (0, 3, 4)) for i, rect in enumerate(regions)]
    atlas('salvage.webp', poses + units, 4)
    sail = source('sail')
    atlas('harbor.webp', [cell(keyed(sail, rect, 'magenta'), 104, 5) for rect in quadrants(sail.width)], 2)
    grid = source('grid')
    grid_regions = [(86, 22, 407, 511), (510, 120, 1063, 494), (1109, 14, 1445, 516),
                    (65, 574, 429, 912), (507, 528, 1023, 980)]
    atlas('rail.webp', [cell(keyed(grid, rect, 'green'), 104, 5, turn=i >= 3) for i, rect in enumerate(grid_regions)], 3)
    props = source('props')
    atlas('archive.webp', [cell(keyed(props, rect, 'magenta'), 128, 5) for rect in quadrants(props.width)], 2)


if __name__ == '__main__':
    main()
