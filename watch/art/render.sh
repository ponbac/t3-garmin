#!/usr/bin/env bash
# Draws the pictures in resources/ from night.svg and the icon.
set -euo pipefail
here=$(dirname "$(realpath "$0")")
out="$here/../resources"
rsvg-convert --width 54 --height 54 --background-color black "$here/../../assets/icon.svg" -o "$out/launcher.png"
rsvg-convert "$here/night.svg" -o "$out/night.png"
uv run --no-project --with Pillow python3 - "$out/night.png" <<'PY'
import random, sys
from PIL import Image

# The watch has fewer shades than the picture. A little noise keeps the dark sky from showing in steps.
night = Image.open(sys.argv[1]).convert("RGB")
random.seed(3)
pixels = night.load()
for y in range(night.height):
    for x in range(night.width):
        noise = random.uniform(-3.5, 3.5)
        pixels[x, y] = tuple(max(0, min(255, round(part + noise))) for part in pixels[x, y])
night.save(sys.argv[1], optimize=True)
PY
