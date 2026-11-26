"""Vitrola's portable MP3 player, standing upright facing -Y.

ScreenArt carries the replaceable album texture. Progress scales along local X.
"""
import math

import kit


def build():
    kit.reset()
    root = kit.empty("PortablePlayer")
    face = kit.empty("Face", parent=root)
    face.rotation_euler.x = math.pi / 2

    graphite = kit.material("AnodizedGraphite", (0.077, 0.087, 0.097), metallic=0.58, roughness=0.34)
    steel = kit.material("SatinSteel", (0.49, 0.44, 0.36), metallic=0.88, roughness=0.27)
    rubber = kit.material("DarkRecess", (0.013, 0.018, 0.023), roughness=0.69)
    glass = kit.material("DisplayGlass", (0.022, 0.03, 0.037), roughness=0.2, coat=0.65)
    lcd = kit.material("LcdPanel", (0.022, 0.031, 0.043), roughness=0.28,
                       emission=(0.07, 0.11, 0.16), emission_strength=0.32)
    amber = kit.material("AmberDisplay", (0.84, 0.43, 0.115), roughness=0.4,
                         emission=(1.0, 0.51, 0.14), emission_strength=0.85)
    print_ink = kit.material("WarmPrint", (0.72, 0.71, 0.62), roughness=0.65)
    muted_ink = kit.material("MutedPrint", (0.27, 0.29, 0.30), roughness=0.65)
    wheel = kit.material("WheelRubber", (0.072, 0.080, 0.084), roughness=0.61)

    kit.rounded_rect_prism("Midframe", 0.063, 0.104, 0.0085, 0.0085,
                           steel, face, bevel=0.0016)
    kit.rounded_rect_prism("RearPanel", 0.0616, 0.1026, 0.0028, 0.008,
                           graphite, face, (0, 0, -0.00485), bevel=0.00115)
    kit.rounded_rect_prism("Faceplate", 0.0616, 0.1026, 0.0028, 0.008,
                           graphite, face, (0, 0, 0.0047), bevel=0.00115)

    kit.rounded_rect_prism("GlassBezel", 0.053, 0.041, 0.0012, 0.003,
                           glass, face, (0, 0.0227, 0.00613), bevel=0.00035)
    kit.rounded_rect_prism("LCD", 0.0486, 0.0362, 0.00026, 0.0012,
                           lcd, face, (0, 0.0227, 0.00672))
    cover = kit.box("ScreenArt", (0.023, 0.023, 0.00017),
                    (-0.0105, 0.0253, 0.00689), kit.art_material(), face)
    kit.planar_uv(cover, "x", "y", 0.023, 0.023)
    kit.text("Format", "MP3", 0.0054, (0.0058, 0.0328, 0.00688),
             amber, face, extrude=0.000035, align="LEFT")
    kit.text("DisplayLabel", "PLAYER", 0.0027, (0.0058, 0.0263, 0.00688),
             print_ink, face, extrude=0.000035, align="LEFT")
    kit.boxes_mesh("DisplayMeters", [
        ((0.007 + i * 0.00175, 0.0165 + h / 2, 0.0069), (0.00075, h, 0.00012), 0)
        for i, h in enumerate((0.0012, 0.0028, 0.0041, 0.0023, 0.0034, 0.00155, 0.00265))
    ], amber, face)
    kit.box("ProgressTrack", (0.044, 0.0015, 0.00015), (0, 0.0091, 0.00691), muted_ink, face)
    pivot = kit.empty("ProgressPivot", (-0.022, 0.0091, 0.00703), face)
    progress = kit.empty("Progress", parent=pivot)
    kit.box("ProgressBar", (0.044, 0.0015, 0.00015), (0.022, 0, 0), amber, progress)

    cy = -0.0216
    kit.cylinder("WheelSeat", 0.0198, 0.00065, (0, cy, 0.0061), rubber, face, vertices=128)
    kit.disc("WheelTrim", 0.0191, (0, cy, 0.00644), steel, face, vertices=128, inner=0.0184)
    kit.disc("Wheel", 0.0184, (0, cy, 0.00646), wheel, face, vertices=128, inner=0.0092)
    kit.cylinder("ButtonGasket", 0.0092, 0.00062, (0, cy, 0.00615), rubber, face)
    kit.cylinder("CenterButton", 0.0085, 0.00105, (0, cy, 0.00646), graphite, face, bevel=0.00033)
    kit.cylinder("CenterIndicator", 0.00115, 0.00018, (0, cy, 0.00708), amber, face, vertices=32)
    kit.text("MenuMark", "MENU", 0.0034, (0, cy + 0.0139, 0.00652),
             print_ink, face, extrude=0.000035)
    kit.text("PrevMark", "|<<", 0.0038, (-0.0139, cy, 0.00652),
             print_ink, face, extrude=0.000035)
    kit.text("NextMark", ">>|", 0.0038, (0.0139, cy, 0.00652),
             print_ink, face, extrude=0.000035)
    play = kit.disc("PlayMark", 0.0013, (-0.001, cy - 0.0137, 0.00652), print_ink, face, vertices=3)
    play.rotation_euler.z = -math.pi / 2
    for i in range(2):
        kit.box(f"PauseMark{i}", (0.00052, 0.002, 0.00007),
                (0.001 + i * 0.00085, cy - 0.0137, 0.00652), print_ink, face)
    kit.text("Wordmark", "V I T R O L A", 0.00285, (0, -0.044, 0.00615),
             print_ink, face, extrude=0.000035)

    # Recess liners, terminals and the physical hold switch.
    edge_rotation = (math.pi / 2, 0, 0)
    kit.cylinder("JackRing", 0.00265, 0.00058, (-0.019, 0.05164, 0), graphite, face,
                 vertices=40, rotation=edge_rotation)
    kit.cylinder("JackSocket", 0.00167, 0.00045, (-0.019, 0.052, 0), rubber, face,
                 vertices=32, rotation=edge_rotation)
    kit.box("HoldRecess", (0.012, 0.00072, 0.0035), (0.015, 0.0516, 0), rubber, face, bevel=0.00032)
    kit.box("HoldSwitch", (0.0055, 0.00134, 0.0026), (0.017, 0.0519, 0), steel, face, bevel=0.00054)
    kit.box("ChargePort", (0.0106, 0.0006, 0.0037), (0, -0.05175, 0), rubber, face, bevel=0.00024)
    kit.box("ChargeTerminal", (0.0078, 0.00016, 0.00055), (0, -0.0521, 0), steel, face)
    kit.text("RearWordmark", "VITROLA", 0.006, (0, 0.01, -0.00627), steel, face,
             rotation=(0, math.pi, 0), extrude=0.000035)
    kit.text("RearLabel", "PORTABLE AUDIO", 0.003, (0, 0.003, -0.00627), muted_ink, face,
             rotation=(0, math.pi, 0), extrude=0.000035)
    kit.contact_shadow("ContactShadow", 0.091, 0.041, -0.0525, root, strength=0.43)
    return root


if __name__ == "__main__":
    import sys
    out = sys.argv[sys.argv.index("--") + 1]
    build()
    kit.render_preview(out.replace(".glb", ".png"), (0.058, -0.21, 0.041), lens=65)
    kit.export_glb(out)
