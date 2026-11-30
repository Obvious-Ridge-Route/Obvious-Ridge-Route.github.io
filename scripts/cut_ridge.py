#!/usr/bin/env python3
"""Cut the mountain out of the hero photo so the live sky can show behind it.

Usage:
  python3 scripts/cut_ridge.py [--source assets/images/ridge.jpg] [--preview .sky-cache/ridge-preview.png]

Writes assets/images/ridge-layer.webp (full resolution) and ridge-layer-small.webp
(half size), cropped to the mountain with a transparent sky; ridge-glow.webp, the
haze around the peak as its own semi-transparent layer; and _data/ridge.yml, which
the layout reads to size and place both layers. Requires Pillow.

The photo's sky is near-black with baked-in stars and a smooth haze around the
peak, while the mountain is lit and runs down to the bottom edge. A median filter
removes the stars, then the ridge in each column is the first step up in
brightness that stays above sky level all the way down, no higher than the
summit, refined to a fraction of a pixel at full size. Edge pixels are un-mixed
from the haze behind them so the cut-out sits cleanly on any sky.
"""
import argparse
import os
import statistics
import sys

from PIL import Image, ImageDraw, ImageFilter

SOURCE = "assets/images/ridge.jpg"
OUT_FULL = "assets/images/ridge-layer.webp"
OUT_SMALL = "assets/images/ridge-layer-small.webp"
OUT_GLOW = "assets/images/ridge-glow.webp"
DATA = "_data/ridge.yml"
GLOW_SCALE = 4  # the haze is smooth, so it is kept at a quarter of the photo's size
GLOW_CEIL = 0.5  # glow color brightness; opacity carries the rest, so it stays semi-transparent

STEP = 4  # brightness rise (0-255) across 4 half-size pixels that marks the ridge
SKY = 11  # the star-free sky is darker than this; the mountain never is
SNOW = 70  # only lit snow is this bright, so its highest point is the summit
SUPERSAMPLE = 4
FOOT_FADE = 64  # px over which the dim left foot fades in


def ridge_line(lum):
    """The y of the mountain's top edge in every column, or None where there is no mountain."""
    width, height = lum.size
    half = lum.resize((width // 2, height // 2), Image.BOX)
    starless = half.filter(ImageFilter.MedianFilter(7)).filter(ImageFilter.GaussianBlur(1))
    hw, hh = starless.size
    px = starless.load()

    summit = min(y for y in range(hh) for x in range(0, hw, 2) if px[x, y] >= SNOW)
    coarse = [None] * hw
    for x in range(hw):
        column = [px[x, y] for y in range(hh)]
        floor = [0] * hh
        lowest = 255
        for y in range(hh - 1, -1, -1):
            lowest = min(lowest, column[y])
            floor[y] = lowest
        for y in range(max(2, summit - 6), hh - 3):
            if column[y + 2] - column[y - 2] >= STEP and floor[y + 3] >= SKY:
                coarse[x] = y
                break

    # Refine on the full-size photo, lightly cleaned of stars. Near the summit the haze is
    # bright enough for the coarse pass to stop up to 40 px early, so the edge is the first
    # steep step into the mountain below it (at least 60% of the steepest within 48 px),
    # placed where it crosses halfway.
    fine = lum.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(0.8))
    fpx = fine.load()
    ridge = [None] * width
    for x in range(width):
        y0 = coarse[min(hw - 1, x // 2)]
        if y0 is None:
            continue
        y0 *= 2
        window = range(max(2, y0 - 8), min(height - 3, y0 + 48))
        rises = {y: fpx[x, y + 1] - fpx[x, y - 1] for y in window}
        steepest = max(rises.values())
        edge = next(y for y in window if rises[y] >= 0.6 * steepest) if steepest > 0 else y0
        low, high = fpx[x, max(0, edge - 4)], fpx[x, min(height - 1, edge + 4)]
        mid = (low + high) / 2
        ridge[x] = float(edge)
        for y in range(max(0, edge - 4), min(height - 1, edge + 4)):
            a, b = fpx[x, y], fpx[x, y + 1]
            if a != b and (a - mid) * (b - mid) <= 0:
                ridge[x] = y + (mid - a) / (b - a) + 0.5
                break
    return ridge


JUMP = 5  # px between neighboring columns; the real ridge here is never this steep
TOWER = 48  # widest false bump to remove, in columns


def interpolate(line, left, right):
    for x in range(left + 1, right):
        t = (x - left) / (right - left)
        line[x] = line[left] + t * (line[right] - line[left])


def remove_towers(line, start, end):
    """Flatten narrow bumps and notches with near-vertical sides, which stars or haze
    sitting on the ridge can leave; the real profile changes gradually."""
    x = start + 1
    while x <= end:
        step = line[x] - line[x - 1]
        if abs(step) > JUMP:
            back = next(
                (k for k in range(x + 1, min(end, x + TOWER) + 1) if (line[k] - line[k - 1]) * step < 0 and abs(line[k] - line[k - 1]) > JUMP),
                None,
            )
            if back is not None:
                interpolate(line, x - 1, back)
                x = back + 1
                continue
        x += 1


def clean(ridge):
    """Fill gaps, drop spikes and towers, and run the mountain to the photo's right edge."""
    width = len(ridge)
    found = [x for x, y in enumerate(ridge) if y is not None]
    if not found:
        raise SystemExit("no ridge found; check the source image")
    start, end = found[0], found[-1]
    line = ridge[:]
    for x in range(start, end + 1):
        if line[x] is None:
            left = max(i for i in range(start, x) if line[i] is not None)
            right = min(i for i in range(x + 1, end + 1) if line[i] is not None)
            interpolate(line, left, right)
    for x in range(start, end + 1):
        window = [line[i] for i in range(max(start, x - 3), min(end, x + 3) + 1)]
        median = statistics.median(window)
        if abs(line[x] - median) > 6:
            line[x] = median
    remove_towers(line, start, end)
    if end >= width - 120:
        slope = (line[end] - line[end - 30]) / 30
        for x in range(end + 1, width):
            line[x] = line[end] + slope * (x - end)
        end = width - 1
    return line, start, end


def background_color(rgb, x, y):
    """The sky or haze color just above the ridge in one column, ignoring stars."""
    samples = [rgb.getpixel((x, yy)) for yy in range(max(0, y - 12), max(1, y - 5))]
    return tuple(statistics.median(channel) for channel in zip(*samples))


def cut(source):
    photo = Image.open(source).convert("RGB")
    width, height = photo.size
    line, start, end = clean(ridge_line(photo.convert("L")))

    # Anti-aliased coverage: the area under the ridge, drawn at 4x and scaled down.
    big = Image.new("L", (width * SUPERSAMPLE, height * SUPERSAMPLE), 0)
    points = [((x + 0.5) * SUPERSAMPLE, line[x] * SUPERSAMPLE) for x in range(start, end + 1)]
    points += [((end + 1) * SUPERSAMPLE, height * SUPERSAMPLE), (start * SUPERSAMPLE, height * SUPERSAMPLE)]
    ImageDraw.Draw(big).polygon(points, fill=255)
    alpha = big.resize((width, height), Image.BOX)
    # The mountain's foot is barely brighter than the sky, so let it dissolve rather than end in a cut.
    apx = alpha.load()
    for x in range(start, min(width, start + FOOT_FADE)):
        fade = ((x - start) / FOOT_FADE) ** 1.5
        for y in range(int(line[x]) - 2, height):
            apx[x, y] = round(apx[x, y] * fade)

    # Un-mix edge pixels from the haze behind them: c = (observed - (1 - a) * bg) / a.
    color = photo.copy()
    cpx = color.load()
    for x in range(start, end + 1):
        top = int(line[x])
        bg = background_color(photo, x, top)
        solid = cpx[x, min(height - 1, top + 3)]
        for y in range(max(0, top - 2), min(height, top + 3)):
            a = apx[x, y] / 255
            if a <= 0 or a >= 1:
                continue
            if a < 0.25:
                cpx[x, y] = solid
                continue
            cpx[x, y] = tuple(
                max(0, min(255, round((c - (1 - a) * b) / a))) for c, b in zip(cpx[x, y], bg)
            )

    layer = color.convert("RGBA")
    layer.putalpha(alpha)
    top = max(0, int(min(line[start : end + 1])) - 2)
    box = (max(0, start - 2), top, width, height)
    layer = layer.crop(box)
    peak_column = min(range(start, end + 1), key=lambda x: line[x])
    peak = ((peak_column - box[0]) / layer.width, (line[peak_column] - box[1]) / layer.height)
    return layer, peak, box, glow_layer(photo, alpha)


def glow_layer(photo, alpha):
    """The haze around the peak, without stars, the mountain, or the sky's own darkness,
    as a semi-transparent image and its box in photo pixels."""
    width, height = photo.size
    size = (width // GLOW_SCALE, height // GLOW_SCALE)
    small = photo.resize(size, Image.BOX).filter(ImageFilter.MedianFilter(5))
    # Pixels on or near the mountain mix in snow, so they are left out and replaced by a
    # weighted average of the haze around them (normalized convolution): close in near the
    # ridge, wider deep inside. Behind the ridge the glow then simply carries on.
    covered = alpha.resize(size, Image.BOX).point(lambda v: 255 if v > 5 else 0).filter(ImageFilter.MaxFilter(5))
    known = covered.point(lambda v: 0 if v else 255)
    masked = Image.composite(small, Image.new("RGB", size), known)
    near = (masked.filter(ImageFilter.GaussianBlur(10)).load(), known.filter(ImageFilter.GaussianBlur(10)).load())
    far = (masked.filter(ImageFilter.GaussianBlur(48)).load(), known.filter(ImageFilter.GaussianBlur(48)).load())
    filled = small.copy()
    spx, kpx = filled.load(), known.load()
    sw, sh = size
    rim = known.filter(ImageFilter.MinFilter(3)).point(lambda v: 255 - v)
    rim_pixels = [spx[x, y] for y in range(sh) for x in range(sw) if kpx[x, y] and rim.getpixel((x, y))]
    haze = tuple(round(statistics.median(channel)) for channel in zip(*rim_pixels))
    for y in range(sh):
        for x in range(sw):
            if kpx[x, y]:
                continue
            num, den = near if near[1][x, y] >= 8 else far
            weight = den[x, y]
            # Deep inside the mountain the weights are tiny and rounding shows; it is hidden
            # there anyway, so it takes the plain haze color instead.
            spx[x, y] = tuple(min(255, round(c * 255 / weight)) for c in num[x, y]) if weight >= 16 else haze
    corner = [spx[x, y] for x in range(sw // 3) for y in range(sh // 3)]
    base = [statistics.median(channel) for channel in zip(*corner)]

    glow = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    gpx = glow.load()
    for y in range(sh):
        for x in range(sw):
            rise = [max(0.0, c - b) for c, b in zip(spx[x, y], base)]
            strength = max(rise) / 255
            if strength <= 0:
                continue
            a = min(1.0, strength / GLOW_CEIL)
            gpx[x, y] = tuple(min(255, round(c / a)) for c in rise) + (round(a * 255),)
    glow = glow.convert("RGBa").filter(ImageFilter.GaussianBlur(3)).convert("RGBA")
    bbox = glow.getchannel("A").point(lambda v: 255 if v > 2 else 0).getbbox()
    glow = glow.crop(bbox)
    return glow, tuple(v * GLOW_SCALE for v in bbox)


def save(layer, path, scale=1.0):
    if scale != 1.0:
        size = (round(layer.width * scale), round(layer.height * scale))
        layer = layer.convert("RGBa").resize(size, Image.LANCZOS).convert("RGBA")
    layer.save(path, "WEBP", quality=82, method=6)
    return layer.size, os.path.getsize(path)


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", default=SOURCE)
    parser.add_argument("--preview", help="also write the layer over a bright color to check its edges")
    args = parser.parse_args(argv)

    layer, (peak_x, peak_y), box, (glow, glow_box) = cut(args.source)
    full, full_bytes = save(layer, OUT_FULL)
    small, small_bytes = save(layer, OUT_SMALL, 0.5)
    glow.save(OUT_GLOW, "WEBP", quality=90, method=6)
    glow_bytes = os.path.getsize(OUT_GLOW)
    lw, lh = box[2] - box[0], box[3] - box[1]
    placement = (
        (glow_box[0] - box[0]) / lw * 100,
        (glow_box[1] - box[1]) / lh * 100,
        (glow_box[2] - glow_box[0]) / lw * 100,
        (glow_box[3] - glow_box[1]) / lh * 100,
    )
    with open(DATA, "w", encoding="utf-8") as out:
        out.write("# Written by scripts/cut_ridge.py from assets/images/ridge.jpg. Do not edit by hand.\n")
        out.write(f"src: /{OUT_FULL}\nwidth: {full[0]}\nheight: {full[1]}\n")
        out.write(f"src_small: /{OUT_SMALL}\nwidth_small: {small[0]}\nheight_small: {small[1]}\n")
        out.write("# Where the summit sits, as fractions of the layer's width and height.\n")
        out.write(f"peak_x: {peak_x:.4f}\npeak_y: {peak_y:.4f}\n")
        out.write("# The glow layer's box, as percentages of the mountain layer's width and height.\n")
        out.write(f"glow_src: /{OUT_GLOW}\nglow_width: {glow.width}\nglow_height: {glow.height}\n")
        out.write("glow_left: {:.2f}\nglow_top: {:.2f}\nglow_w: {:.2f}\nglow_h: {:.2f}\n".format(*placement))
    print(f"{OUT_FULL}: {full[0]}x{full[1]}, {full_bytes // 1024} KB")
    print(f"{OUT_SMALL}: {small[0]}x{small[1]}, {small_bytes // 1024} KB")
    print(f"{OUT_GLOW}: {glow.width}x{glow.height}, {glow_bytes // 1024} KB")
    print(f"peak at {peak_x:.3f} across, {peak_y:.3f} down")

    if args.preview:
        backdrop = Image.new("RGBA", layer.size, (255, 0, 160, 255))
        Image.alpha_composite(backdrop, layer).convert("RGB").save(args.preview)
        print(f"preview: {args.preview}")


if __name__ == "__main__":
    main(sys.argv[1:])
