"""Early-2000s USB pen drive: translucent shell, visible circuit board, activity LED.

Animated nodes: LedGlowPivot/LedGlow (scale toggles the lit LED). The sticker uses AlbumArt.
"""
import math

import kit


def build():
    kit.reset()
    root = kit.empty("PenDrive")
    shell = kit.material("TranslucentShell", (0.2, 0.45, 0.95), roughness=0.08, coat=1.0, alpha=0.5)
    pcb = kit.material("Pcb", (0.05, 0.28, 0.14), roughness=0.45, coat=0.4)
    chip = kit.material("Chip", (0.02, 0.02, 0.025), roughness=0.35)
    gold = kit.material("Gold", (1.0, 0.78, 0.36), metallic=1.0, roughness=0.2)
    steel = kit.material("Steel", (0.86, 0.87, 0.89), metallic=1.0, roughness=0.16)
    hole = kit.material("Hole", (0.01, 0.01, 0.012), roughness=0.8)
    insulator = kit.material("Insulator", (0.94, 0.94, 0.92), roughness=0.5)
    led_off = kit.material("LedLens", (0.55, 0.18, 0.08), roughness=0.1, coat=1.0)
    led_on = kit.material("LedLit", (1.0, 0.45, 0.2), emission=(1.0, 0.42, 0.15), emission_strength=8.0)
    sticker = kit.material("StickerEdge", (0.95, 0.95, 0.93), roughness=0.6)
    art = kit.art_material()

    L, W, H = 0.058, 0.019, 0.0095
    face = kit.empty("Face", (0, 0, 0), root)
    kit.rounded_rect_prism("Shell", L, W, H, 0.006, shell, face, (0, 0, 0), bevel=0.0025)
    kit.box("Board", (0.045, 0.0135, 0.0012), (0.001, 0, -0.0008), pcb, face)
    kit.box("FlashChip", (0.018, 0.011, 0.0016), (-0.008, 0, 0.0006), chip, face, bevel=0.0003)
    kit.box("Controller", (0.007, 0.007, 0.0012), (0.012, 0.002, 0.0004), chip, face, bevel=0.0002)
    kit.box("Crystal", (0.005, 0.0022, 0.0018), (0.019, -0.004, 0.0004), steel, face, bevel=0.0004)
    for i in range(6):
        kit.box(f"Pin{i}", (0.0008, 0.0016, 0.0003), (-0.0165 + i * 0.0034, 0.0061, 0.0003), gold, face)
    # Connector: steel shell with the two square openings and the white tongue.
    cx = L / 2 + 0.006
    kit.box("ConnectorShell", (0.0125, 0.012, 0.0045), (cx, 0, 0), steel, face, bevel=0.0003)
    for y in (-0.0028, 0.0028):
        kit.box(f"ConnectorHole{y}", (0.0028, 0.0026, 0.0002), (cx + 0.001, y, 0.00226), hole, face)
    kit.box("Tongue", (0.0118, 0.0098, 0.0016), (cx + 0.0002, 0, -0.0008), insulator, face)
    # Sticker with the cover art on the top face.
    kit.box("StickerBase", (0.03, 0.0148, 0.0002), (-0.009, 0, H / 2 + 0.0001), sticker, face)
    label = kit.box("Sticker", (0.0285, 0.0135, 0.0002), (-0.009, 0, H / 2 + 0.00025), art, face)
    kit.planar_uv(label, "x", "y", 0.0285, 0.0285)
    # Lanyard loop.
    kit.tube_along("Lanyard", [(-L / 2 + 0.003, -0.004, 0), (-L / 2 - 0.006, -0.005, 0), (-L / 2 - 0.009, 0, 0), (-L / 2 - 0.006, 0.005, 0), (-L / 2 + 0.003, 0.004, 0)], 0.0009, steel, face)
    # Activity LED: lens always visible, lit cap scaled in and out by the app.
    kit.cylinder("Led", 0.0014, 0.0012, (0.022, -0.0062, H / 2 - 0.0004), led_off, face, vertices=24)
    glow_pivot = kit.empty("LedGlowPivot", (0.022, -0.0062, H / 2 + 0.0002), face)
    glow = kit.empty("LedGlow", (0, 0, 0), glow_pivot)
    kit.cylinder("LedCap", 0.0016, 0.0006, (0, 0, 0), led_on, glow, vertices=24)
    face.rotation_euler = (math.radians(12), math.radians(-8), math.radians(-14))
    kit.contact_shadow("ContactShadow", 0.095, 0.04, -0.016, root, strength=0.45)
    return root


if __name__ == "__main__":
    import sys
    out = sys.argv[sys.argv.index("--") + 1]
    build()
    kit.render_preview(out.replace(".glb", ".png"), (0.02, -0.11, 0.09), target=(0.004, 0, 0), lens=60)
    kit.export_glb(out)
