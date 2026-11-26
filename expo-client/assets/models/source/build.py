"""Builds every playback device into ../<name>.glb (and a preview PNG next to this script).

Usage (from expo-client/):  npm run models
Requires Blender 5.x (BLENDER env var or /Applications/Blender.app on macOS).
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE)
CACHE = os.path.join(HERE, ".cache")
BLENDER = os.environ.get("BLENDER", "/Applications/Blender.app/Contents/MacOS/Blender")
MODELS = {"turntable": [], "discman": [], "ipod": [], "usbstick": [], "cassette": [CACHE]}


def main(selected):
    for name, extra in MODELS.items():
        if selected and name not in selected:
            continue
        target = os.path.join(OUT, f"{name}.glb")
        code = (
            "import sys; sys.path.insert(0, %r); sys.argv = ['build', '--', %r] + %r; "
            "exec(open(%r).read())" % (HERE, target, extra, os.path.join(HERE, f"{name}.py"))
        )
        print(f"→ {name}", flush=True)
        subprocess.run([BLENDER, "-b", "--factory-startup", "--python-expr", code], check=True, stdout=subprocess.DEVNULL)
        preview = target.replace(".glb", ".png")
        if os.path.exists(preview):
            os.replace(preview, os.path.join(HERE, "previews", f"{name}.png"))


if __name__ == "__main__":
    os.makedirs(os.path.join(HERE, "previews"), exist_ok=True)
    main(sys.argv[1:])
