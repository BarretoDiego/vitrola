#!/usr/bin/env python3
"""Export the web's SVG originals to native PNGs. Requires Chrome and Pillow."""

import argparse
import base64
from io import BytesIO
from pathlib import Path
import shutil
import subprocess
import tempfile

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SVG_DIR = ROOT / "homelab-music/discoteca/static/scenery"
NATIVE_DIRS = (ROOT / "expo-client/assets/scenery", ROOT / "mac-companion/assets/scenery")
SCENES = ("horizonte", "aurora", "atlantico", "metropole", "jardim", "cobre", "sintonia", "orbita")
WIDTH, HEIGHT = 1440, 360
SUPERSAMPLE = 2


def render(chrome: str, temp: Path) -> dict[str, bytes]:
    # Render the same SVG subset used in the browser, including gradient masks.
    rows = []
    for scene in SCENES:
        data = base64.b64encode((SVG_DIR / f"{scene}.svg").read_bytes()).decode("ascii")
        rows.append(f'<img alt="" src="data:image/svg+xml;base64,{data}">')
    source = temp / "scenery.html"
    source.write_text(
        '<!doctype html><meta charset="utf-8"><style>body{margin:0}'
        f'img{{display:block;width:{WIDTH}px;height:{HEIGHT}px}}</style>' + "".join(rows),
        encoding="utf-8",
    )
    sheet = temp / "scenery.png"
    subprocess.run(
        [chrome, "--headless", "--disable-extensions", "--hide-scrollbars",
         f"--force-device-scale-factor={SUPERSAMPLE}", "--default-background-color=00000000",
         f"--user-data-dir={temp / 'profile'}", f"--screenshot={sheet}",
         f"--window-size={WIDTH},{HEIGHT * len(SCENES)}", source.as_uri()],
        check=True, capture_output=True, text=True,
    )
    assets = {}
    row_width, row_height = WIDTH * SUPERSAMPLE, HEIGHT * SUPERSAMPLE
    with Image.open(sheet) as image:
        if image.mode != "RGBA" or image.size != (row_width, row_height * len(SCENES)):
            raise ValueError(f"Dimensões ou transparência inválidas: {image.size}, {image.mode}")
        for index, scene in enumerate(SCENES):
            artwork = image.crop((0, index * row_height, row_width, (index + 1) * row_height))
            artwork = artwork.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)
            minimum, maximum = artwork.getchannel("A").getextrema()
            if minimum != 0 or maximum < 128:
                raise ValueError(f"Arte vazia ou sem transparência: {scene}")
            buffer = BytesIO()
            artwork.save(buffer, format="PNG", optimize=True)
            assets[scene] = buffer.getvalue()
    return assets


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", default=shutil.which("google-chrome") or shutil.which("chromium")
                        or "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="discoteca-scenery-") as directory:
        try:
            assets = render(args.chrome, Path(directory))
        except subprocess.CalledProcessError as error:
            parser.exit(1, error.stderr)
    for destination in NATIVE_DIRS:
        destination.mkdir(parents=True, exist_ok=True)
        for scene, data in assets.items():
            (destination / f"{scene}.png").write_bytes(data)


if __name__ == "__main__":
    main()
