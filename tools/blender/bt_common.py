"""Shared helpers for the bit-4i Blender generators.

Run a generator with:
  blender -b --factory-startup --python tools/blender/<script>.py -- --out <dir> [--seed N]
Units are metres. The front of every asset faces Blender -Y, which the glTF
exporter turns into three.js +Z. The origin sits on the floor, at the footprint centre.
"""
import argparse
import json
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Vector, noise

DEFAULT_SEED = 7


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, help="output directory for the .glb files")
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    return parser.parse_args(argv)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _linear(channel):
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_color):
    h = hex_color.lstrip("#")
    return tuple(_linear(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (1.0,)


_MATERIALS = {}


def material(name, hex_color, roughness=0.85, emission=0.0):
    """One Principled material per name; the map recolours or swaps it by that name."""
    if name in _MATERIALS and _MATERIALS[name].name in bpy.data.materials:
        return _MATERIALS[name]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = hex_to_linear(hex_color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if emission > 0:
        bsdf.inputs["Emission Color"].default_value = hex_to_linear(hex_color)
        bsdf.inputs["Emission Strength"].default_value = emission
    mat.diffuse_color = hex_to_linear(hex_color)
    _MATERIALS[name] = mat
    return mat


def new_object(name, mesh_data, mat=None):
    obj = bpy.data.objects.new(name, mesh_data)
    bpy.context.scene.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def box(name, size, center, mat, bevel=0.0, segments=2):
    """An axis-aligned box (size and centre in metres), optionally bevelled."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, calc_uvs=True)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = new_object(name, mesh, mat)
    obj.location = Vector(center)
    if bevel > 0:
        add_bevel(obj, bevel, segments)
    return obj


def cylinder(name, radius, depth, center, mat, vertices=10, bevel=0.0, segments=2):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=vertices, radius1=radius, radius2=radius,
                          depth=depth, calc_uvs=True)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = new_object(name, mesh, mat)
    obj.location = Vector(center)
    if bevel > 0:
        add_bevel(obj, bevel, segments)
    return obj


def add_bevel(obj, width, segments):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)


def apply_modifiers(obj):
    """Bake the modifier stack into the mesh (no operators, so no context needed)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), depsgraph=depsgraph)
    old = obj.data
    obj.modifiers.clear()
    obj.data = mesh
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return obj


def join(objects, name):
    """Bake every object's modifiers and transform, then merge them into one mesh object."""
    bm = bmesh.new()
    slots = []
    for obj in objects:
        apply_modifiers(obj)
        for mat in obj.data.materials:
            if mat not in slots:
                slots.append(mat)
        part = bmesh.new()
        part.from_mesh(obj.data)
        remap = {i: slots.index(m) for i, m in enumerate(obj.data.materials)}
        for face in part.faces:
            face.material_index = remap.get(face.material_index, 0)
        bmesh.ops.transform(part, matrix=obj.matrix_world, verts=part.verts)
        tmp = bpy.data.meshes.new("tmp")
        part.to_mesh(tmp)
        part.free()
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        bpy.data.objects.remove(obj)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for mat in slots:
        mesh.materials.append(mat)
    return new_object(name, mesh)


def union(body, details):
    """Join overlapping details before triangulating their shared faces."""
    bpy.context.view_layer.update()
    for detail in details:
        mod = body.modifiers.new("Join", "BOOLEAN")
        mod.operation = "UNION"
        mod.solver = "EXACT"
        mod.material_mode = "TRANSFER"
        mod.object = detail
        apply_modifiers(body)
        bpy.data.objects.remove(detail)
    return body


def open_underside(obj):
    """The board or lawn closes the model bottom."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    floor = min(vertex.co.z for vertex in mesh.verts)
    underside = [face for face in mesh.faces if all(abs(vertex.co.z - floor) < 1e-6 for vertex in face.verts)]
    bmesh.ops.delete(mesh, geom=underside, context="FACES_ONLY")
    mesh.to_mesh(obj.data)
    mesh.free()


def shade(obj, smooth=False):
    for poly in obj.data.polygons:
        poly.use_smooth = smooth


def drop_to_floor(obj, *with_objs):
    """Move so the lowest vertex sits at z = 0 and the footprint is centred on x, y; with_objs move by the same shift."""
    xs = [v.co.x for v in obj.data.vertices]
    ys = [v.co.y for v in obj.data.vertices]
    zs = [v.co.z for v in obj.data.vertices]
    shift = Vector((-(min(xs) + max(xs)) / 2, -(min(ys) + max(ys)) / 2, -min(zs)))
    for o in (obj, *with_objs):
        for v in o.data.vertices:
            v.co += shift


def triangle_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def noise_displace(obj, strength, scale, offset, octaves=3):
    """Move each vertex along its normal by fractal noise (deterministic for a given offset)."""
    mesh = obj.data
    for v in mesh.vertices:
        n = noise.fractal(v.co * scale + offset, 0.5, 2.0, octaves)
        v.co += v.normal * n * strength


def remesh(obj, voxel_size):
    mod = obj.modifiers.new("Remesh", "REMESH")
    mod.mode = "VOXEL"
    mod.voxel_size = voxel_size
    mod.adaptivity = 0.0
    apply_modifiers(obj)


def decimate_to(obj, target_triangles):
    tris = triangle_count(obj)
    if tris <= target_triangles:
        return
    mod = obj.modifiers.new("Decimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = target_triangles / tris
    apply_modifiers(obj)


def export_glb(obj_or_objs, out_dir, name, animations=False):
    """Export the objects as <name>.glb and record its triangle count in stats.json."""
    objs = obj_or_objs if isinstance(obj_or_objs, (list, tuple)) else [obj_or_objs]
    os.makedirs(out_dir, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(out_dir, name + ".glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_yup=True,
                              export_apply=False, export_animations=animations,
                              export_animation_mode="ACTIONS",
                              export_cameras=False, export_lights=False)
    tris = sum(triangle_count(o) for o in objs if o.type == "MESH")
    stats_path = os.path.join(out_dir, "stats.json")
    stats = json.load(open(stats_path)) if os.path.exists(stats_path) else {}
    stats[name] = {"triangles": tris, "bytes": os.path.getsize(path)}
    json.dump(stats, open(stats_path, "w"), indent=2, sort_keys=True)
    print(f"EXPORT {name} triangles={tris} bytes={stats[name]['bytes']}")
    return path


def rng(seed, salt=0):
    return random.Random(seed * 1000 + salt)
