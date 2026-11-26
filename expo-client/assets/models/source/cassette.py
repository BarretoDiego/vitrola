"""Walkman-style cassette player with the tape inside, plus the tape case showing the cover.

Base model: "Portable Cassette Player" by Mateusz Sadek, Poly Haven, CC0
(https://polyhaven.com/a/portable_cassette_player); downloaded on demand.
Animated nodes: ReelLeftPivot/ReelLeft, ReelRightPivot/ReelRight (spin around the tape's normal).
The tape label and the case insert (J-card) use the AlbumArt material.
"""
import json
import math
import os
import urllib.request

import bmesh
import bpy
from mathutils import Vector

import kit

ASSET = "portable_cassette_player"


def fetch(cache):
    folder = os.path.join(cache, ASSET)
    gltf = os.path.join(folder, f"{ASSET}_1k.gltf")
    if os.path.exists(gltf):
        return gltf
    os.makedirs(folder, exist_ok=True)
    files = json.loads(_get(f"https://api.polyhaven.com/files/{ASSET}"))["gltf"]["1k"]["gltf"]
    _save(files["url"], gltf)
    for path, info in files.get("include", {}).items():
        target = os.path.join(folder, path)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        _save(info["url"], target)
    return gltf


def _get(url):
    # Poly Haven rejects the default Python user agent; identify as a generic build script.
    request = urllib.request.Request(url, headers={"User-Agent": "selfstream-model-build/1.0"})
    with urllib.request.urlopen(request) as reply:
        return reply.read()


def _save(url, path):
    with open(path, "wb") as handle:
        handle.write(_get(url))


def label_with_holes(name, x0, x1, z0, z1, holes, y, mat, parent, step=0.0004):
    """Flat label in XZ facing -Y with round cut-outs over the reel hubs; UVs span the label."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    nx, nz = int((x1 - x0) / step), int((z1 - z0) / step)
    verts = [[bm.verts.new((x0 + i * step, y, z0 + k * step)) for k in range(nz + 1)] for i in range(nx + 1)]
    for i in range(nx):
        for k in range(nz):
            cx, cz = x0 + (i + 0.5) * step, z0 + (k + 0.5) * step
            if any((cx - hx) ** 2 + (cz - hz) ** 2 < r * r for hx, hz, r in holes):
                continue
            bm.faces.new((verts[i][k], verts[i + 1][k], verts[i + 1][k + 1], verts[i][k + 1]))
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    kit._link(obj, parent)
    mesh.materials.append(mat)
    # Portrait label (tape inserted upright): rotate the art a quarter turn so it reads like the
    # printed label of a tape seen in a player, centre-cropped to the label's proportions.
    width, height = x1 - x0, z1 - z0
    uv = mesh.uv_layers.new().data
    for loop in mesh.loops:
        co = mesh.vertices[loop.vertex_index].co
        u = (co.z - z0) / height
        v = 1 - (co.x - x0) / width
        span = width / height
        uv[loop.index].uv = (u, 0.5 + (v - 0.5) * span)
    for poly in mesh.polygons:
        poly.use_smooth = False
    return obj


def reel(name, center, parent, hub_mat, spoke_mat):
    pivot = kit.empty(f"{name}Pivot", center, parent)
    pivot.rotation_euler = (math.pi / 2, 0, 0)  # local Z = tape normal (towards the viewer)
    spinner = kit.empty(name, (0, 0, 0), pivot)
    kit.disc(f"{name}Hub", 0.0052, (0, 0, 0), hub_mat, spinner, vertices=48, inner=0.0024)
    for i in range(6):
        a = 2 * math.pi * i / 6
        tooth = kit.box(f"{name}Tooth{i}", (0.0012, 0.0006, 0.0007), (0.0024 * math.cos(a), 0.0024 * math.sin(a), 0.0002), spoke_mat, spinner)
        tooth.rotation_euler = (0, 0, a)
    return spinner


def build(cache):
    kit.reset()
    bpy.ops.import_scene.gltf(filepath=fetch(cache))
    root = kit.empty("CassettePlayer")
    player = bpy.data.objects["portable_cassette_player"]
    tape = bpy.data.objects["portable_cassette_player_casette"]
    lid = bpy.data.objects["portable_cassette_player_lid"]
    for obj in (player, tape, lid):
        obj.parent = root
    # Clearer lid window so the tape label and the turning reels show through it.
    glass = bpy.data.materials.get("portable_cassette_player_glass")
    if glass is not None:
        # The scanned glass carries baked smudges in its textures; drop them for a clean window.
        bsdf = glass.node_tree.nodes.get("Principled BSDF")
        for socket in ("Base Color", "Alpha", "Roughness", "Metallic", "Normal"):
            for link in list(bsdf.inputs[socket].links):
                glass.node_tree.links.remove(link)
        bsdf.inputs["Base Color"].default_value = (0.85, 0.9, 1.0, 1.0)
        bsdf.inputs["Alpha"].default_value = 0.14
        bsdf.inputs["Roughness"].default_value = 0.03
        bsdf.inputs["Metallic"].default_value = 0.0
        glass.surface_render_method = "BLENDED"

    # Move the tape from beside the player into the bay behind the lid window.
    offset = Vector((-0.0784, 0.0071, 0.0006))
    tape.location += offset
    art = kit.art_material()
    hubs = [(0.0799, 0.0389), (0.0799, -0.0026)]
    front = -0.0195 + offset.y - 0.0002
    holes = [(x + offset.x, z + offset.z, 0.0058) for x, z in hubs]
    label_with_holes("TapeLabel", 0.0714 + offset.x, 0.1064 + offset.x, -0.0259 + offset.z, 0.0621 + offset.z, holes, front, art, root)
    hub_mat = kit.material("ReelHub", (0.94, 0.94, 0.92), roughness=0.35)
    spoke_mat = kit.material("ReelSpoke", (0.8, 0.8, 0.78), roughness=0.4)
    reel("ReelLeft", (hubs[0][0] + offset.x, front + 0.0012, hubs[0][1] + offset.z), root, hub_mat, spoke_mat)
    reel("ReelRight", (hubs[1][0] + offset.x, front + 0.0012, hubs[1][1] + offset.z), root, hub_mat, spoke_mat)

    # Tape case standing to the right with the J-card printed with the full cover.
    case = kit.empty("TapeCase", (0.085, 0.018, 0.0), root)
    case.rotation_euler = (0, 0, math.radians(-24))
    clear = kit.material("CaseAcrylic", (0.92, 0.95, 1.0), roughness=0.03, alpha=0.22)
    spine = kit.material("CaseSpine", (0.06, 0.06, 0.07), roughness=0.3)
    kit.box("CaseShell", (0.07, 0.0165, 0.109), (0, 0, 0.0545 - 0.056), clear, case, bevel=0.0012)
    insert = kit.box("JCard", (0.066, 0.0004, 0.066), (0, -0.0078, 0.024 - 0.056 + 0.0545), art, case)
    kit.planar_uv(insert, "x", "z", 0.066, 0.066)
    kit.box("JCardSpine", (0.066, 0.0004, 0.041), (0, -0.0078, 0.024 - 0.056 + 0.0545 - 0.0535), spine, case)
    kit.box("CaseHinge", (0.072, 0.004, 0.006), (0, 0.006, -0.054), clear, case, bevel=0.001)
    kit.contact_shadow("ContactShadow", 0.26, 0.09, -0.057, root, strength=0.5)
    return root


if __name__ == "__main__":
    import sys
    args = sys.argv[sys.argv.index("--") + 1:]
    out, cache = args[0], args[1]
    build(cache)
    kit.render_preview(out.replace(".glb", ".png"), (0.05, -0.32, 0.06), target=(0.02, 0, 0.008), lens=50)
    kit.export_glb(out)
