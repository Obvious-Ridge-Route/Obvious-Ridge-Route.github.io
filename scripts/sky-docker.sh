#!/bin/sh
# Build the night sky data in assets/sky/ with Python, OpenEXR, NumPy, and Pillow,
# without installing them locally. Requires Docker.
#
#   sh scripts/sky-docker.sh                 # every file
#   sh scripts/sky-docker.sh stars moon      # only some: stars zones milkyway moon credits
#
# Downloads are cached in .sky-cache/ and pip packages in the `orr-pip` Docker volume.
# Sources are downloaded here with curl first: networks that re-sign HTTPS traffic with
# their own certificate (company proxies) are trusted by this machine but not by Docker.
set -eu

cd "$(dirname "$0")/.."

mkdir -p .sky-cache
python3 scripts/build_sky_data.py --downloads | while read -r url name; do
  [ -s ".sky-cache/$name" ] || curl -fsSL --retry 3 -o ".sky-cache/$name" "$url"
done

docker run --rm \
  -v "$PWD":/srv/site \
  -v orr-pip:/root/.cache/pip \
  -w /srv/site \
  python:3.12-slim \
  sh -c "pip install --quiet --root-user-action=ignore --disable-pip-version-check 'OpenEXR==3.3.*' 'numpy==2.*' 'pillow==11.*' && python scripts/build_sky_data.py $*"
