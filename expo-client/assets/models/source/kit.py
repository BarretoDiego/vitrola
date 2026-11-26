"""Helpers shared by the Blender scripts that build the "Tocando agora" playback devices.

Run with Blender 5.x in background mode (see build.py). Units are meters at real-world scale;
the app frames each model by its bounding box. Animated parts follow one convention: a
positioned empty named `<Part>Pivot` holds a child named `<Part>` whose local transform is
identity, so the app can set the child's rotation/scale every frame without losing placement.
The cover art goes on any mesh using the material named `AlbumArt` (base-color texture).
"""
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ART_MATERIAL = "AlbumArt"


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    return scene


# ---------- materials ----------

def material(name, color=(0.8, 0.8, 0.8), metallic=0.0, roughness=0.5, coat=0.0, coat_roughness=0.05,
             emission=None, emission_strength=0.0, alpha=1.0, transmission=0.0, texture=None, roughness_texture=None):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    bsdf.inputs["Alpha"].default_value = alpha
    bsdf.inputs["Transmission Weight"].default_value = transmission
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0 or transmission > 0:
        mat.surface_render_method = "BLENDED"
    if texture is not None:
        node = nodes.new("ShaderNodeTexImage")
        node.image = texture
        mat.node_tree.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    if roughness_texture is not None:
        node = nodes.new("ShaderNodeTexImage")
        node.image = roughness_texture
        node.image.colorspace_settings.name = "Non-Color"
        mat.node_tree.links.new(node.outputs["Color"], bsdf.inputs["Roughness"])
    return mat


def image(name, pixels):
    """pixels: float array (h, w, 4) in 0..1, row 0 = bottom (Blender convention)."""
    h, w, _ = pixels.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    img.pixels.foreach_set(pixels.astype(np.float32).ravel())
    img.pack()
    return img


def art_material():
    """Cover-art slot: a textured material the app replaces at runtime with the album cover."""
    px = np.ones((8, 8, 4), dtype=np.float32)
    px[..., 0:3] = (0.42, 0.38, 0.55)
    return material(ART_MATERIAL, roughness=0.55, texture=image("AlbumArtPlaceholder", px))


def radial_uv(obj, radius):
    """Planar top-down UVs so a disc shows a centred square image (cover art on labels)."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new()
    uv = mesh.uv_layers.active.data
    for loop in mesh.loops:
        co = mesh.vertices[loop.vertex_index].co
        uv[loop.index].uv = (0.5 + co.x / (2 * radius), 0.5 + co.y / (2 * radius))


def planar_uv(obj, axis_u="x", axis_v="z", size_u=1.0, size_v=1.0, center=(0.0, 0.0)):
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new()
    uv = mesh.uv_layers.active.data
    for loop in mesh.loops:
        co = mesh.vertices[loop.vertex_index].co
        u = (getattr(co, axis_u) - center[0]) / size_u + 0.5
        v = (getattr(co, axis_v) - center[1]) / size_v + 0.5
        uv[loop.index].uv = (u, v)


# ---------- geometry ----------

def _link(obj, parent=None):
    bpy.context.collection.objects.link(obj) if obj.name not in bpy.context.collection.objects else None
    if parent is not None:
        obj.parent = parent
    return obj


def empty(name, location=(0, 0, 0), parent=None):
    obj = bpy.data.objects.new(name, None)
    obj.location = location
    return _link(obj, parent)


def _finish(obj, name, mat, parent, bevel=0.0, segments=3, smooth=True, subdivide=0):
    obj.name = name
    obj.data.name = name
    if mat is not None:
        obj.data.materials.append(mat)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.harden_normals = True
    if subdivide:
        mod = obj.modifiers.new("Subdivision", "SUBSURF")
        mod.levels = subdivide
        mod.render_levels = subdivide
    if smooth:
        for poly in obj.data.polygons:
            poly.use_smooth = True
    if parent is not None:
        obj.parent = parent
    return obj


def box(name, size, location=(0, 0, 0), mat=None, parent=None, bevel=0.0, segments=3):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.active_object
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return _finish(obj, name, mat, parent, bevel, segments, smooth=bevel > 0)


def cylinder(name, radius, depth, location=(0, 0, 0), mat=None, parent=None, vertices=96, bevel=0.0,
             segments=3, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=location, rotation=rotation)
    obj = bpy.context.active_object
    return _finish(obj, name, mat, parent, bevel, segments)


def disc(name, radius, location=(0, 0, 0), mat=None, parent=None, vertices=128, inner=0.0):
    """Flat disc (or ring when `inner` > 0) facing +Z."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    if inner > 0:
        outer_ring = [bm.verts.new((radius * math.cos(a), radius * math.sin(a), 0)) for a in _angles(vertices)]
        inner_ring = [bm.verts.new((inner * math.cos(a), inner * math.sin(a), 0)) for a in _angles(vertices)]
        for i in range(vertices):
            j = (i + 1) % vertices
            bm.faces.new((outer_ring[i], outer_ring[j], inner_ring[j], inner_ring[i]))
    else:
        bmesh.ops.create_circle(bm, cap_ends=True, segments=vertices, radius=radius)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    _link(obj)
    if mat is not None:
        mesh.materials.append(mat)
    radial_uv(obj, radius)
    if parent is not None:
        obj.parent = parent
    return obj


def _angles(n):
    return [2 * math.pi * i / n for i in range(n)]


def boxes_mesh(name, items, mat=None, parent=None):
    """Many small boxes as ONE mesh (strobe dots, grilles): items = [(center, size, z_rotation)]."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    for center, size, rot in items:
        result = bmesh.ops.create_cube(bm, size=1.0)
        verts = result["verts"]
        bmesh.ops.scale(bm, vec=Vector(size), verts=verts)
        bmesh.ops.rotate(bm, verts=verts, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(rot, 3, "Z"))
        bmesh.ops.translate(bm, verts=verts, vec=Vector(center))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    _link(obj, parent)
    if mat is not None:
        mesh.materials.append(mat)
    return obj


def contact_shadow(name, width, depth, z=0.0, parent=None, strength=0.55, plane="XY"):
    """Soft blob shadow that grounds a device (alpha-blended radial gradient, baked once)."""
    size = 256
    yy, xx = np.mgrid[0:size, 0:size]
    u = (xx + 0.5) / size * 2 - 1
    v = (yy + 0.5) / size * 2 - 1
    r = np.clip(np.sqrt(u * u + v * v), 0, 1)
    px = np.zeros((size, size, 4), dtype=np.float32)
    px[..., 3] = (1 - r) ** 2.2 * strength
    mat = material(f"{name}Mat", (0, 0, 0), roughness=1.0, alpha=0.999, texture=image(f"{name}Tex", px))
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    tex = [n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE"][0]
    for link in list(bsdf.inputs["Base Color"].links):
        mat.node_tree.links.remove(link)
    bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1)
    mat.node_tree.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    mat.surface_render_method = "BLENDED"
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, z))
    obj = bpy.context.active_object
    obj.scale = (width, depth, 1)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if plane == "XZ":
        obj.rotation_euler = (math.pi / 2, 0, 0)
    return _finish(obj, name, mat, parent, smooth=False)


def rounded_rect_prism(name, width, height, depth, radius, mat=None, parent=None, location=(0, 0, 0), bevel=0.0, corner_segments=12):
    """Extruded rounded rectangle in the XY plane (player body, shells), centred, depth along Z."""
    hw, hh, r = width / 2, height / 2, min(radius, width / 2, height / 2)
    outline = []
    for cx, cy, start in ((hw - r, hh - r, 0), (-hw + r, hh - r, 90), (-hw + r, -hh + r, 180), (hw - r, -hh + r, 270)):
        for k in range(corner_segments + 1):
            a = math.radians(start + 90 * k / corner_segments)
            outline.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bottom = [bm.verts.new((x, y, -depth / 2)) for x, y in outline]
    top = [bm.verts.new((x, y, depth / 2)) for x, y in outline]
    bm.faces.new(top)
    bm.faces.new(list(reversed(bottom)))
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bottom[i], bottom[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    _link(obj)
    planar_uv(obj, "x", "y", width, height)
    return _finish(obj, name, mat, parent, bevel, 4, smooth=True)


def _recalc_normals(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()


def tube_along(name, points, radius, mat=None, parent=None):
    """Smooth tube following a polyline (tone arm, lanyard)."""
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = 6
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for bp, co in zip(spline.bezier_points, points):
        bp.co = co
        bp.handle_left_type = bp.handle_right_type = "AUTO"
    curve.use_fill_caps = True
    obj = bpy.data.objects.new(name, curve)
    _link(obj, parent)
    if mat is not None:
        curve.materials.append(mat)
    return obj


def text(name, body, size, location, mat=None, parent=None, rotation=(0, 0, 0), extrude=0.0002, align="CENTER"):
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size
    curve.extrude = extrude
    curve.align_x = align
    curve.align_y = "CENTER"
    obj = bpy.data.objects.new(name, curve)
    obj.location = location
    obj.rotation_euler = rotation
    _link(obj, parent)
    if mat is not None:
        curve.materials.append(mat)
    return obj


# ---------- output ----------

def convert_curves_to_mesh():
    for obj in list(bpy.data.objects):
        if obj.type in {"CURVE", "FONT"}:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.convert(target="MESH")


def export_glb(path):
    convert_curves_to_mesh()
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_apply=True,
        export_image_format="JPEG",
        export_jpeg_quality=90,
        export_yup=True,
        export_extras=False,
        export_lights=False,
        export_cameras=False,
    )


def render_preview(path, camera_location, target=(0, 0, 0), lens=60, samples=48, resolution=900):
    """Studio render with one of Blender's bundled HDRIs, close to Filament's default IBL."""
    scene = bpy.context.scene
    world = bpy.data.worlds.new("Studio")
    world.use_nodes = True
    env = world.node_tree.nodes.new("ShaderNodeTexEnvironment")
    studio = os.path.join(os.path.dirname(bpy.app.binary_path), "..", "Resources")
    exr = _find_hdri(studio)
    if exr:
        env.image = bpy.data.images.load(exr)
        world.node_tree.links.new(env.outputs["Color"], world.node_tree.nodes["Background"].inputs["Color"])
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0
    scene.world = world
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = lens
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    cam.location = camera_location
    direction = Vector(target) - Vector(camera_location)
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    sun = bpy.data.objects.new("Key", bpy.data.lights.new("Key", "SUN"))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(30))
    bpy.context.collection.objects.link(sun)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.device = "CPU"
    scene.render.film_transparent = True
    scene.render.resolution_x = resolution
    scene.render.resolution_y = resolution
    scene.view_settings.view_transform = "AgX"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)
    bpy.data.objects.remove(sun)


def _find_hdri(root):
    for base, _, files in os.walk(root):
        for f in files:
            if f.endswith(".exr") and "studiolights" in base and "world" in base:
                if "studio" in f or "interior" in f:
                    return os.path.join(base, f)
    for base, _, files in os.walk(root):
        for f in files:
            if f.endswith(".exr") and "studiolights" in base:
                return os.path.join(base, f)
    return None
