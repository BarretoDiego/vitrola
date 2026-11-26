"""Portable CD player (mid-90s style) with the lid open and the disc spinning.

Animated nodes: DiscPivot/Disc (spins around Z), DisplayGlowPivot/DisplayGlow (scale shows the LCD
backlight). The printed disc face uses the AlbumArt material.
"""
import math

import kit


def build():
    kit.reset()
    root = kit.empty("Discman")
    body = kit.material("Graphite", (0.17, 0.18, 0.2), metallic=0.85, roughness=0.32, coat=0.3, coat_roughness=0.2)
    silver = kit.material("SilverTrim", (0.82, 0.83, 0.86), metallic=1.0, roughness=0.18)
    well = kit.material("Well", (0.045, 0.046, 0.05), roughness=0.6)
    plastic = kit.material("BlackPlastic", (0.03, 0.03, 0.033), roughness=0.38)
    lens = kit.material("LaserLens", (0.1, 0.25, 0.6), metallic=0.2, roughness=0.05, coat=1.0)
    glass = kit.material("SmokedWindow", (0.35, 0.4, 0.5), roughness=0.04, alpha=0.32)
    lcd = kit.material("Lcd", (0.06, 0.09, 0.07), roughness=0.25)
    glow = kit.material("LcdGlow", (0.55, 0.9, 0.7), emission=(0.45, 1.0, 0.7), emission_strength=1.5, roughness=0.4)
    rim = kit.material("DiscRim", (0.86, 0.87, 0.9), metallic=1.0, roughness=0.08)
    hub = kit.material("ClearHub", (0.9, 0.92, 0.95), roughness=0.05, alpha=0.4)
    art = kit.art_material()
    label = kit.material("LabelInk", (0.85, 0.86, 0.88), roughness=0.5)

    r, h = 0.068, 0.026
    kit.cylinder("Body", r, h, (0, 0, h / 2), body, root, vertices=160, bevel=0.005, segments=5)
    kit.cylinder("TopTrim", r - 0.001, 0.0016, (0, 0, h + 0.0002), silver, root, vertices=160, bevel=0.0006)
    kit.cylinder("DiscWell", 0.062, 0.003, (0, 0, h - 0.0005), well, root, vertices=160)
    # Laser sled visible beside the hub.
    kit.box("SledRail", (0.008, 0.032, 0.0015), (0.0, -0.034, h + 0.0005), plastic, root)
    kit.cylinder("Lens", 0.0026, 0.0012, (0.0, -0.03, h + 0.0014), lens, root, vertices=32)
    kit.cylinder("Hub", 0.0105, 0.004, (0, 0, h + 0.002), silver, root, vertices=64, bevel=0.0008)

    disc_pivot = kit.empty("DiscPivot", (0, 0, h + 0.0045), root)
    disc = kit.empty("Disc", (0, 0, 0), disc_pivot)
    kit.cylinder("DiscCore", 0.06, 0.0012, (0, 0, 0), rim, disc, vertices=192)
    kit.disc("DiscArt", 0.0575, (0, 0, 0.00062), art, disc, vertices=192, inner=0.0185)
    kit.disc("DiscClearHub", 0.0185, (0, 0, 0.00063), hub, disc, vertices=96, inner=0.0075)
    for i in range(3):
        a = 2 * math.pi * i / 3
        kit.box(f"HubClip{i}", (0.003, 0.0016, 0.002), (0.0065 * math.cos(a), 0.0065 * math.sin(a), 0.0016), silver, disc).rotation_euler = (0, 0, a)

    # Lid hinged at the back, opened past vertical with a smoked window.
    hinge = kit.empty("LidHinge", (0, r - 0.004, h + 0.002), root)
    lid = kit.empty("Lid", (0, 0, 0), hinge)
    kit.cylinder("LidShell", r, 0.006, (0, -r + 0.004, 0.003), body, lid, vertices=160, bevel=0.002)
    inner_y = -r + 0.004
    kit.cylinder("LidLiner", 0.058, 0.0015, (0, inner_y, -0.00045),
                 plastic, lid, vertices=144, bevel=0.00055)
    rim_inside = kit.disc("LidInnerRing", 0.0595, (0, inner_y, -0.0006), silver, lid,
                          vertices=144, inner=0.0575)
    rim_inside.rotation_euler.x = math.pi
    kit.cylinder("LidClamp", 0.014, 0.0032, (0, inner_y, -0.0019),
                 body, lid, vertices=72, bevel=0.0011)
    kit.cylinder("LidClampCap", 0.0065, 0.0011, (0, inner_y, -0.0034),
                 silver, lid, vertices=48, bevel=0.0004)
    kit.disc("LidWindow", 0.03, (0, -r + 0.004, 0.0062), glass, lid, vertices=96)
    kit.text("LidBrand", "DIGITAL AUDIO", 0.0045, (0, -r + 0.04, 0.0062), label, lid)
    kit.text("LidModel", "ESP · 40 sec", 0.0032, (0, -r - 0.004 + 0.044 - 0.054, 0.0062), label, lid)
    hinge.rotation_euler = (math.radians(-108), 0, 0)
    kit.box("HingeBar", (0.03, 0.006, 0.005), (0, r - 0.003, h + 0.002), silver, root, bevel=0.0015)

    # Front: LCD and transport keys.
    kit.box("LcdPanel", (0.032, 0.0015, 0.009), (0, -r + 0.0005, h * 0.55), lcd, root, bevel=0.0006)
    glow_pivot = kit.empty("DisplayGlowPivot", (0, -r - 0.0004, h * 0.55), root)
    glow_node = kit.empty("DisplayGlow", (0, 0, 0), glow_pivot)
    kit.box("LcdSegments", (0.022, 0.0004, 0.004), (0, 0, 0), glow, glow_node)
    for i, x in enumerate((-0.03, -0.022, 0.022, 0.03)):
        a = math.atan2(-r, x)
        key = kit.box(f"Key{i}", (0.006, 0.004, 0.005), (x, -math.sqrt(max(r * r - x * x, 0)) + 0.0015, h * 0.55), silver, root, bevel=0.0012)
        key.rotation_euler = (0, 0, a + math.pi / 2)
    kit.contact_shadow("ContactShadow", 0.2, 0.2, -0.0002, root)
    kit.cylinder("PhonesJack", 0.0022, 0.004, (r - 0.004, 0.012, h * 0.5), plastic, root, vertices=24, rotation=(0, math.pi / 2, 0))
    return root


if __name__ == "__main__":
    import sys
    out = sys.argv[sys.argv.index("--") + 1]
    build()
    kit.render_preview(out.replace(".glb", ".png"), (0.08, -0.33, 0.32), target=(0, 0.025, 0.075), lens=55)
    kit.export_glb(out)
