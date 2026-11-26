"""Direct-drive turntable (generic 1970s/80s DJ deck), real scale in meters.

Animated nodes: RecordPivot/Record (spins around Z), TonearmPivot/Tonearm (swings around Z),
StartLed (emissive while playing). Label uses the AlbumArt material.
"""
import math

import numpy as np

import kit


def groove_textures():
    size = 1024
    y, x = np.mgrid[0:size, 0:size]
    u = (x + 0.5) / size * 2 - 1
    v = (y + 0.5) / size * 2 - 1
    r = np.sqrt(u * u + v * v)
    grooves = 0.5 + 0.5 * np.sin(r * 2600)
    # Silent gaps between tracks read as brighter rings.
    gaps = np.zeros_like(r)
    for g in (0.47, 0.56, 0.65, 0.74, 0.83, 0.91):
        gaps = np.maximum(gaps, np.clip(1 - np.abs(r - g) / 0.004, 0, 1))
    band = (r > 0.34) & (r < 0.985)
    color = np.full((size, size, 4), 1.0, dtype=np.float32)
    shade = 0.006 + band * (grooves * 0.004 + gaps * 0.014) + (r >= 0.985) * 0.008
    color[..., 0] = shade
    color[..., 1] = shade
    color[..., 2] = shade * 1.08
    rough = np.full((size, size, 4), 1.0, dtype=np.float32)
    rvals = np.where(band, 0.16 + grooves * 0.12 - gaps * 0.08, 0.10)
    rough[..., 0] = rough[..., 1] = rough[..., 2] = rvals
    return kit.image("VinylGrooves", color), kit.image("VinylGrooveRoughness", rough)


def build():
    kit.reset()
    root = kit.empty("Turntable")

    aluminium = kit.material("BrushedAluminium", (0.72, 0.73, 0.75), metallic=0.95, roughness=0.32)
    dark_top = kit.material("SatinBlack", (0.035, 0.036, 0.04), metallic=0.4, roughness=0.42, coat=0.4, coat_roughness=0.2)
    rubber = kit.material("Rubber", (0.02, 0.02, 0.022), roughness=0.85)
    chrome = kit.material("Chrome", (0.92, 0.93, 0.95), metallic=1.0, roughness=0.08)
    felt = kit.material("Slipmat", (0.015, 0.015, 0.018), roughness=0.95)
    groove_color, groove_rough = groove_textures()
    vinyl = kit.material("Vinyl", (1, 1, 1), roughness=0.2, coat=0.25, coat_roughness=0.1, texture=groove_color, roughness_texture=groove_rough)
    vinyl_edge = kit.material("VinylEdge", (0.02, 0.02, 0.022), roughness=0.25)
    led = kit.material("StartLed", (0.9, 0.25, 0.2), emission=(1.0, 0.3, 0.2), emission_strength=0.0, roughness=0.3)
    strobe = kit.material("StrobeDots", (0.85, 0.86, 0.88), metallic=1.0, roughness=0.18)
    plastic = kit.material("BlackPlastic", (0.03, 0.03, 0.033), roughness=0.38)
    art = kit.art_material()

    # Plinth: thick body with a slightly inset top plate.
    kit.box("Plinth", (0.453, 0.353, 0.07), (0, 0, 0.035), dark_top, root, bevel=0.006, segments=4)
    kit.box("TopPlate", (0.445, 0.345, 0.004), (0, 0, 0.0715), aluminium, root, bevel=0.0015)
    for x, y in ((-0.19, -0.14), (0.19, -0.14), (-0.19, 0.14), (0.19, 0.14)):
        kit.cylinder("Foot", 0.03, 0.022, (x, y, -0.01), rubber, root, vertices=48, bevel=0.004)

    # Platter with strobe dots and rubber mat.
    cx, cy, top = -0.045, 0.012, 0.0735
    kit.cylinder("Platter", 0.166, 0.022, (cx, cy, top + 0.011), aluminium, root, vertices=160, bevel=0.0015)
    dots = []
    for i in range(4):
        z = top + 0.004 + i * 0.0045
        for k in range(90):
            a = 2 * math.pi * k / 90 + i * 0.02
            dots.append(((cx + 0.1662 * math.cos(a), cy + 0.1662 * math.sin(a), z), (0.0016, 0.0035, 0.0018), a))
    kit.boxes_mesh("StrobeDots", dots, strobe, root)
    kit.cylinder("Mat", 0.152, 0.003, (cx, cy, top + 0.0235), felt, root, vertices=128)

    # Record: spins with its label; the spindle stays put.
    record_pivot = kit.empty("RecordPivot", (cx, cy, top + 0.025), root)
    record = kit.empty("Record", (0, 0, 0), record_pivot)
    kit.cylinder("RecordBody", 0.1505, 0.0016, (0, 0, 0.0008), vinyl_edge, record, vertices=192)
    kit.disc("RecordSurface", 0.1505, (0, 0, 0.00165), vinyl, record, vertices=192)
    kit.disc("Label", 0.05, (0, 0, 0.0017), art, record, vertices=96)
    kit.cylinder("Spindle", 0.0036, 0.018, (cx, cy, top + 0.033), chrome, root, vertices=32, bevel=0.001)

    # Tone arm: S-shaped tube, headshell and cartridge, counterweight; base stays fixed.
    px, py = 0.155, 0.11
    kit.cylinder("ArmBase", 0.034, 0.012, (px, py, top + 0.006), aluminium, root, vertices=64, bevel=0.002)
    kit.cylinder("ArmBaseRing", 0.026, 0.01, (px, py, top + 0.017), plastic, root, vertices=64, bevel=0.002)
    kit.cylinder("ArmPillar", 0.011, 0.032, (px, py, top + 0.03), chrome, root, vertices=32, bevel=0.002)
    arm_pivot = kit.empty("TonearmPivot", (px, py, top + 0.046), root)
    arm = kit.empty("Tonearm", (0, 0, 0), arm_pivot)
    kit.cylinder("Gimbal", 0.012, 0.014, (0, 0, 0), chrome, arm, vertices=32, bevel=0.002)
    # Tube points in local space: from behind the pivot, through an S-curve, to the headshell.
    kit.tube_along("ArmTube", [(0, 0.045, 0), (0, 0, 0), (-0.01, -0.09, -0.002), (0.012, -0.17, -0.006), (0.004, -0.215, -0.008)], 0.0042, chrome, arm)
    kit.cylinder("Counterweight", 0.016, 0.028, (0, 0.056, 0), kit.material("DarkMetal", (0.1, 0.1, 0.11), metallic=0.9, roughness=0.35), arm, vertices=48, bevel=0.002, rotation=(math.pi / 2, 0, 0))
    head = kit.box("Headshell", (0.019, 0.042, 0.004), (0.004, -0.232, -0.009), plastic, arm, bevel=0.0012)
    head.rotation_euler = (0, 0, math.radians(-18))
    kit.box("Cartridge", (0.013, 0.02, 0.012), (0.004, -0.236, -0.017), kit.material("CartridgeBody", (0.05, 0.05, 0.055), roughness=0.3), arm, bevel=0.0015)
    kit.box("FingerLift", (0.012, 0.002, 0.002), (0.016, -0.25, -0.008), chrome, arm)
    # Arm rest and cue lever.
    kit.cylinder("ArmRest", 0.004, 0.026, (px + 0.004, py - 0.21, top + 0.013), chrome, root, vertices=24)
    kit.box("CueLever", (0.006, 0.018, 0.008), (px + 0.045, py - 0.04, top + 0.008), plastic, root, bevel=0.002)

    # Controls: start/stop, 33/45, pitch fader, target light.
    kit.box("StartStop", (0.05, 0.034, 0.006), (-0.185, -0.14, top + 0.003), aluminium, root, bevel=0.002)
    kit.cylinder("StartLed", 0.0025, 0.002, (-0.205, -0.124, top + 0.0062), led, root, vertices=24)
    kit.text("StartLabel", "START·STOP", 0.0045, (-0.185, -0.14, top + 0.0062), plastic, root)
    kit.box("Speed33", (0.022, 0.012, 0.005), (-0.135, -0.145, top + 0.0025), aluminium, root, bevel=0.0015)
    kit.box("Speed45", (0.022, 0.012, 0.005), (-0.108, -0.145, top + 0.0025), aluminium, root, bevel=0.0015)
    kit.text("Label33", "33", 0.0045, (-0.135, -0.145, top + 0.0052), plastic, root)
    kit.text("Label45", "45", 0.0045, (-0.108, -0.145, top + 0.0052), plastic, root)
    kit.box("PitchSlot", (0.008, 0.11, 0.002), (0.195, -0.08, top + 0.001), plastic, root)
    kit.box("PitchKnob", (0.024, 0.012, 0.01), (0.195, -0.08, top + 0.006), aluminium, root, bevel=0.003)
    kit.cylinder("TargetLight", 0.007, 0.012, (-0.205, 0.15, top + 0.006), chrome, root, vertices=32, bevel=0.002)
    kit.contact_shadow("ContactShadow", 0.62, 0.5, -0.0205, root)
    return root


if __name__ == "__main__":
    import sys
    out = sys.argv[sys.argv.index("--") + 1]
    build()
    kit.render_preview(out.replace(".glb", ".png"), (0.32, -0.52, 0.42), target=(0, 0.0, 0.05), lens=50)
    kit.export_glb(out)
