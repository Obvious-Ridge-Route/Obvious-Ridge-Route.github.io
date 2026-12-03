#!/usr/bin/env python3
"""Render the site's icons from assets/favicon.svg.

Usage:
  python3 scripts/make_icons.py

Writes favicon.ico (16, 32, and 48 pixels) at the site root and the 180-pixel
assets/apple-touch-icon.png. The touch icon is a full square with no
transparency, because iOS rounds its corners, and its mark sits a little
smaller to leave room for them.

Requires Google Chrome, to render the SVG (set CHROME to use another binary),
and Pillow (pip install pillow).
"""
import os
import re
import subprocess
import sys
import tempfile

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, "assets", "favicon.svg")
CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
TILE = "#1A1A1C"
TOUCH_MARK_SHARE = 0.7  # of the touch icon's height


def render(svg, size, out_dir, name):
    """Render SVG text at size x size pixels with a transparent background and return the image."""
    svg_path = os.path.join(out_dir, f"{name}.svg")
    with open(svg_path, "w") as f:
        f.write(svg)
    page = os.path.join(out_dir, f"{name}.html")
    with open(page, "w") as f:
        f.write(f'<html><body style="margin:0;background:transparent"><img src="{name}.svg" width="{size}" height="{size}" style="display:block"></body></html>')
    png = os.path.join(out_dir, f"{name}.png")
    subprocess.run(
        [CHROME, "--headless=new", "--hide-scrollbars", "--force-device-scale-factor=1",
         f"--window-size={size},{size}", "--default-background-color=00000000",
         f"--screenshot={png}", f"file://{page}"],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return Image.open(png).convert("RGBA").crop((0, 0, size, size))


def touch_svg(svg):
    """The same mark on a full square tile, with the mark at TOUCH_MARK_SHARE of the height."""
    x, y, w, h = (float(n) for n in re.search(r'viewBox="([^"]+)"', svg).group(1).split())
    mark = 0.8 * h  # favicon.svg sizes its mark to 80% of the tile
    side = mark / TOUCH_MARK_SHARE
    cx, cy = x + w / 2, y + h / 2
    box = f"{cx - side / 2:.4f} {cy - side / 2:.4f} {side:.4f} {side:.4f}"
    svg = re.sub(r'viewBox="[^"]+"', f'viewBox="{box}"', svg)
    return re.sub(r"<rect [^>]+/>", f'<rect x="{cx - side / 2:.4f}" y="{cy - side / 2:.4f}" width="{side:.4f}" height="{side:.4f}" fill="{TILE}"/>', svg, count=1)


def main():
    if not os.path.exists(CHROME):
        sys.exit(f"Chrome not found at {CHROME}; set CHROME to its binary.")
    with open(SOURCE) as f:
        svg = f.read()
    with tempfile.TemporaryDirectory() as tmp:
        large = render(svg, 256, tmp, "favicon")
        ico = os.path.join(ROOT, "favicon.ico")
        large.save(ico, sizes=[(16, 16), (32, 32), (48, 48)])
        touch = render(touch_svg(svg), 180, tmp, "touch")
        flat = Image.new("RGB", touch.size, TILE)
        flat.paste(touch, mask=touch.split()[3])
        png = os.path.join(ROOT, "assets", "apple-touch-icon.png")
        flat.save(png, optimize=True)
    for path in (ico, png):
        print(f"{os.path.relpath(path, ROOT)}: {os.path.getsize(path) // 1024 + 1} KB")


if __name__ == "__main__":
    main()
