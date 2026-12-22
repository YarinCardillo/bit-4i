"""Three rock variants: a subsurfed, stretched cube, noise displaced, voxel remeshed, then decimated.

blender -b --factory-startup --python tools/blender/rocks.py -- --out <dir> [--seed N]
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector, noise

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

VARIANTS = 3
TARGET_TRIANGLES = 220
BASE_SIZE = 0.5          # metres, longest side before displacement
DISPLACE_STRENGTH = 0.07  # subtle on purpose: deep relief reads as glitches at low resolution
DISPLACE_SCALE = 3.0
VOXEL_SIZE = 0.05
TONE_SCALE = 2.2         # frequency of the dark/light patches


def build_rock(seed, index, mats):
    rnd = bt.rng(seed, index)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    stretch = Vector((rnd.uniform(0.9, 1.3), rnd.uniform(0.8, 1.15), rnd.uniform(0.55, 0.85))) * BASE_SIZE
    bmesh.ops.scale(bm, vec=stretch, verts=bm.verts)
    mesh = bpy.data.meshes.new(f"rock_{index}")
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object(f"rock_{index}", mesh)
    obj.rotation_euler = (0, 0, rnd.uniform(0, math.tau))
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = 2
    bt.apply_modifiers(obj)
    offset = Vector((rnd.uniform(-50, 50), rnd.uniform(-50, 50), rnd.uniform(-50, 50)))
    bt.noise_displace(obj, DISPLACE_STRENGTH, DISPLACE_SCALE, offset)
    bt.remesh(obj, VOXEL_SIZE)
    bt.decimate_to(obj, TARGET_TRIANGLES)
    bt.drop_to_floor(obj)
    for m in mats:
        obj.data.materials.append(m)
    for poly in obj.data.polygons:  # colour variation per face from a low-frequency noise
        tone = noise.noise(poly.center * TONE_SCALE + offset)
        poly.material_index = 0 if tone < -0.05 else 1 if tone < 0.15 else 2
    bt.shade(obj, smooth=False)
    return obj


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    mats = [bt.material("rock_dark", "#6b7280"), bt.material("rock", "#8b8f98"), bt.material("rock_light", "#a3a7ae")]
    for i in range(1, VARIANTS + 1):
        rock = build_rock(args.seed, i, mats)
        bt.export_glb(rock, args.out, f"rock_{i}")
        bpy.data.objects.remove(rock)
