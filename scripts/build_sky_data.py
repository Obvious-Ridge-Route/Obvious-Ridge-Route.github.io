#!/usr/bin/env python3
"""Build the night sky's data files in assets/sky/ from pinned public sources.

Usage:
  sh scripts/sky-docker.sh                       # runs this in Docker with OpenEXR, NumPy, and Pillow
  python3 scripts/build_sky_data.py              # if those are installed locally
  python3 scripts/build_sky_data.py --downloads  # print each source URL and cache name

Downloads are cached in .sky-cache/ (git-ignored). Writes:
  assets/sky/stars.bin                stars to magnitude 7.5: position, brightness, color
  assets/sky/zones.json               time zone -> latitude and longitude, plus old alias names
  assets/sky/milkyway-4096.webp       the starless Milky Way in sky coordinates, for desktops
  assets/sky/milkyway-2048.webp       the same at half size, for phones and older graphics chips
  assets/sky/moon.webp                the full Moon on a transparent background
  assets/sky/CREDITS.txt              sources, licenses, and credit lines

stars.bin is little-endian: the bytes "STAR", a version byte, three spare bytes, and a
uint32 count, then 6 bytes per star, brightest first: uint16 right ascension
(degrees / 360 * 65536), int16 declination (degrees / 90 * 32767), uint8 magnitude
((mag + 2) * 25), and uint8 B-V color index ((bv + 0.5) * 100).
"""
import json
import os
import struct
import sys
import tarfile
import urllib.request

OUT = "assets/sky"
CACHE = ".sky-cache"

D3_COMMIT = "7e720a3de062059d4c5400a379146a601d9010e0"
STARS_URL = f"https://raw.githubusercontent.com/ofrohn/d3-celestial/{D3_COMMIT}/data/stars.8.json"
D3_LICENSE_URL = f"https://raw.githubusercontent.com/ofrohn/d3-celestial/{D3_COMMIT}/LICENSE"
TZ_VERSION = "2026f"
TZ_URL = f"https://data.iana.org/time-zones/releases/tzdata{TZ_VERSION}.tar.gz"
MILKYWAY_URL = "https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k.exr"
MOON_URL = "https://svs.gsfc.nasa.gov/vis/a000000/a005500/a005587/frames/730x730_1x1_30p/moon.0059.jpg"

MAG_LIMIT = 7.5  # a long-exposure depth, which matches the density of the hero photo's stars
MILKYWAY_BUDGETS = {4096: 350 * 1024, 2048: 120 * 1024}
MOON_SIZE = 256

DOWNLOADS = {
    "stars": (STARS_URL, f"stars.8-{D3_COMMIT[:7]}.json"),
    "license": (D3_LICENSE_URL, f"d3-celestial-LICENSE-{D3_COMMIT[:7]}"),
    "tzdata": (TZ_URL, f"tzdata{TZ_VERSION}.tar.gz"),
    "milkyway": (MILKYWAY_URL, "milkyway_2020_4k.exr"),
    "moon": (MOON_URL, "moon-2026-0059.jpg"),
}


def fetch(key):
    """Download once into the cache and return the local path."""
    url, name = DOWNLOADS[key]
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        print(f"downloading {url}")
        with urllib.request.urlopen(url, timeout=300) as response, open(path + ".part", "wb") as out:
            while chunk := response.read(1 << 20):
                out.write(chunk)
        os.replace(path + ".part", path)
    return path


# Stars --------------------------------------------------------------------------------


def build_stars():
    with open(fetch("stars"), encoding="utf-8") as source:
        features = json.load(source)["features"]
    stars = []
    for feature in features:
        mag = feature["properties"].get("mag")
        if mag is None or mag > MAG_LIMIT:
            continue
        lon, lat = feature["geometry"]["coordinates"]
        try:
            bv = float(feature["properties"].get("bv"))
        except (TypeError, ValueError):
            bv = 0.6  # a typical Sun-like color when the catalog has none
        stars.append((mag, lon % 360, lat, bv))
    stars.sort()
    data = bytearray(b"STAR" + bytes([1, 0, 0, 0]) + struct.pack("<I", len(stars)))
    for mag, ra, dec, bv in stars:
        data += struct.pack(
            "<HhBB",
            round(ra / 360 * 65536) % 65536,
            max(-32767, min(32767, round(dec / 90 * 32767))),
            max(0, min(255, round((mag + 2) * 25))),
            max(0, min(255, round((bv + 0.5) * 100))),
        )
    with open(os.path.join(OUT, "stars.bin"), "wb") as out:
        out.write(data)
    brightest = stars[0]
    print(f"stars.bin: {len(stars)} stars, {len(data) // 1024} KB; brightest mag {brightest[0]} at RA {brightest[1]:.2f}, Dec {brightest[2]:.2f}")


# Time zones -----------------------------------------------------------------------------


def iso6709(text):
    """'+4151-08739' or '+415100-0873900' -> (41.85, -87.65)."""
    split = max(text.rfind("+"), text.rfind("-"))
    lat, lon = text[:split], text[split:]

    def degrees(part, width):
        sign = -1 if part[0] == "-" else 1
        digits = part[1:]
        whole, rest = int(digits[:width]), digits[width:]
        minutes = int(rest[:2])
        seconds = int(rest[2:4]) if len(rest) >= 4 else 0
        return sign * (whole + minutes / 60 + seconds / 3600)

    return round(degrees(lat, 2), 2), round(degrees(lon, 3), 2)


def build_zones():
    archive = tarfile.open(fetch("tzdata"))

    def lines(name):
        text = archive.extractfile(name).read().decode("utf-8")
        return [line for line in text.splitlines() if line and not line.startswith("#")]

    zones = {}
    # zone.tab names one city per zone, so it wins over zone1970.tab's merged zones.
    for name in ("zone1970.tab", "zone.tab"):
        for line in lines(name):
            fields = line.split("\t")
            zones[fields[2]] = list(iso6709(fields[1]))
    links = {}
    for line in lines("backward"):
        fields = line.split()
        if len(fields) >= 3 and fields[0] == "Link":
            links[fields[2]] = fields[1]

    def resolve(name, depth=0):
        if name in zones or depth > 5:
            return name
        return resolve(links.get(name, name), depth + 1)

    links = {alias: resolve(target) for alias, target in links.items() if alias not in zones and resolve(target) in zones}
    with open(os.path.join(OUT, "zones.json"), "w", encoding="utf-8") as out:
        json.dump({"version": TZ_VERSION, "zones": dict(sorted(zones.items())), "links": dict(sorted(links.items()))}, out, separators=(",", ":"))
    print(f"zones.json: {len(zones)} zones, {len(links)} aliases")


# Milky Way -----------------------------------------------------------------------------


def sky_pixel(ra, dec, width, height):
    # Keep in step with skyTexCoord() in assets/js/sky-math.js.
    """Where right ascension and declination (degrees) fall on NASA's map, which is
    centered on 0h with right ascension increasing to the left."""
    x = ((0.5 - ra / 360) % 1) * width
    y = (90 - dec) / 180 * height
    return int(x) % width, min(height - 1, int(y))


def patch_mean(image, ra, dec, radius=6):
    x, y = sky_pixel(ra, dec, image.shape[1], image.shape[0])
    return float(image[max(0, y - radius) : y + radius + 1, max(0, x - radius) : x + radius + 1].mean())


def build_milkyway():
    import numpy as np
    import OpenEXR
    from PIL import Image, ImageFilter

    with OpenEXR.File(fetch("milkyway")) as exr:
        linear = np.asarray(exr.channels()["RGB"].pixels, dtype=np.float32)
    linear = np.nan_to_num(np.clip(linear, 0, None))
    luminance = linear @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)

    # The galactic center must be far brighter than the galactic north pole, and than the
    # spot mirrored across the map, or the map is flipped or shifted.
    center = patch_mean(luminance, 266.405, -28.936)
    pole = patch_mean(luminance, 192.859, 27.128)
    mirror = patch_mean(luminance, 360 - 266.405, -28.936)
    if not (center > 5 * pole and center > 3 * mirror):
        raise SystemExit(f"Milky Way map orientation check failed: center {center:.4g}, pole {pole:.4g}, mirror {mirror:.4g}")

    # The emptiest 60% of the sky goes to black, then a soft asinh stretch keeps the faint
    # outer band and the bright core both visible in 8 bits; the shader sets the final level.
    floor = float(np.percentile(luminance, 60))
    top = float(np.percentile(luminance, 99.95))
    stretched = np.arcsinh(np.clip(luminance - floor, 0, None) / (top - floor) * 40) / np.arcsinh(40)
    ratio = np.where(luminance > 1e-12, stretched / np.maximum(luminance, 1e-12), 0)[..., None]
    color = linear * ratio
    color = color * 0.85 + stretched[..., None] * 0.15  # a little less saturated, like a photo
    encoded = np.clip(color, 0, 1) ** (1 / 2.2)
    # A 2 px blur removes the grain of countless faint stars, which the eye reads as glow
    # anyway, and shrinks the file about tenfold; the dust lanes are far wider than that.
    image = Image.fromarray((encoded * 255 + 0.5).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))

    for width, budget in MILKYWAY_BUDGETS.items():
        sized = image if image.width == width else image.resize((width, width // 2), Image.LANCZOS)
        path = os.path.join(OUT, f"milkyway-{width}.webp")
        for quality in (70, 64, 58, 52):
            sized.save(path, "WEBP", quality=quality, method=6)
            if os.path.getsize(path) <= budget:
                break
        print(f"milkyway-{width}.webp: {sized.width}x{sized.height}, quality {quality}, {os.path.getsize(path) // 1024} KB")
    print(f"orientation check: center/pole {center / pole:.1f}x, center/mirror {center / mirror:.1f}x")


# Moon ------------------------------------------------------------------------------------


def build_moon():
    from PIL import Image, ImageDraw

    frame = Image.open(fetch("moon")).convert("RGB")
    left, top, right, bottom = frame.convert("L").point(lambda v: 255 if v > 20 else 0).getbbox()
    size = max(right - left, bottom - top)
    cx, cy = (left + right) / 2, (top + bottom) / 2
    disk = frame.crop((round(cx - size / 2), round(cy - size / 2), round(cx + size / 2), round(cy + size / 2)))
    # Anti-aliased round edge: everything outside the disk is transparent.
    scale = 4
    mask = Image.new("L", (disk.width * scale, disk.height * scale), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, disk.width * scale - 1, disk.height * scale - 1), fill=255)
    disk = disk.convert("RGBA")
    disk.putalpha(mask.resize(disk.size, Image.BOX))
    disk = disk.convert("RGBa").resize((MOON_SIZE, MOON_SIZE), Image.LANCZOS).convert("RGBA")
    path = os.path.join(OUT, "moon.webp")
    disk.save(path, "WEBP", quality=84, method=6)
    corner = disk.getpixel((0, 0))[3]
    print(f"moon.webp: {MOON_SIZE}x{MOON_SIZE}, {os.path.getsize(path) // 1024} KB, corner alpha {corner}")


# Credits ----------------------------------------------------------------------------------


def build_credits():
    with open(fetch("license"), encoding="utf-8") as source:
        license_text = source.read().strip()
    text = f"""Sky credits
===========

The night sky behind the ridge on obviousridgeroute.com is drawn from these sources.
Positions and timing are calculated in the visitor's browser for their time zone.

Stars (stars.bin)
  Positions, magnitudes, and colors of stars to magnitude {MAG_LIMIT} from d3-celestial by
  Olaf Frohn, https://github.com/ofrohn/d3-celestial (commit {D3_COMMIT[:7]}), derived
  from XHIP: An Extended Hipparcos Compilation, Anderson E., Francis C. (2012), VizieR
  V/137D. d3-celestial is distributed under this license:

{chr(10).join('    ' + line if line else '' for line in license_text.splitlines())}

Milky Way (milkyway-4096.webp, milkyway-2048.webp)
  NASA/Goddard Space Flight Center Scientific Visualization Studio. Gaia DR2: ESA/Gaia/DPAC.
  The Milky Way background from Deep Star Maps 2020, https://svs.gsfc.nasa.gov/4851,
  toned for display.

Moon (moon.webp)
  NASA's Scientific Visualization Studio. Moon Phase and Libration, 2026,
  https://svs.gsfc.nasa.gov/5587, frame 59 (the full Moon of 3 January 2026).

Places (zones.json)
  The IANA Time Zone Database, release {TZ_VERSION}, https://www.iana.org/time-zones,
  which is in the public domain.

Sun, Moon, and planet positions (computed in assets/js/astro.js)
  Planets: E. M. Standish, Keplerian Elements for Approximate Positions of the Major
  Planets, JPL Solar System Dynamics, https://ssd.jpl.nasa.gov/planets/approx_pos.html.
  Sun and Moon: Jean Meeus, Astronomical Algorithms, second edition (1998).

Meteor showers (computed in assets/js/meteors.js)
  Activity periods, peaks, radiants, speeds, population indices, and rates of the major
  showers from the International Meteor Organization's Meteor Shower Calendar and working
  list of visual meteor showers, https://www.imo.net/resources/calendar/. Activity around
  each peak follows the exponential profile of P. Jenniskens, Meteor stream activity I.
  The annual streams, Astronomy and Astrophysics 287 (1994). Rates are scaled down for
  display.
"""
    with open(os.path.join(OUT, "CREDITS.txt"), "w", encoding="utf-8") as out:
        out.write(text)
    print("CREDITS.txt written")


def main(argv):
    if argv == ["--downloads"]:
        for url, name in DOWNLOADS.values():
            print(url, name)
        return
    os.makedirs(OUT, exist_ok=True)
    only = set(argv)
    for name, step in (("stars", build_stars), ("zones", build_zones), ("milkyway", build_milkyway), ("moon", build_moon), ("credits", build_credits)):
        if not only or name in only:
            step()


if __name__ == "__main__":
    main(sys.argv[1:])
