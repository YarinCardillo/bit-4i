"""A ruined pillar: extruded plinth, shaft and capital, a boolean cut for the broken top,
and a subtle per-brick relief with colour variation.

blender -b --factory-startup --python tools/blender/ruin.py -- --out <dir> [--seed N]
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

PLINTH = (0.64, 0.2)     # width, height
SHAFT = (0.5, 1.7)       # width, height
CAPITAL = (0.6, 0.14)
BRICK_ROWS = 8
BRICK_COLUMNS = 3
RELIEF = (-0.006, 0.01)  # metres along the face normal: subtle, deep relief reads as glitches
CUT_HEIGHT = 1.55        # the broken top is a tilted plane crossing the shaft here


def pillar_bmesh():
    """Plinth, shaft and capital: a square swept up through (height, width) steps (an extrusion of the base)."""
    steps = [(0.0, PLINTH[0]), (PLINTH[1], PLINTH[0]), (PLINTH[1], SHAFT[0]), (PLINTH[1] + SHAFT[1], SHAFT[0]),
             (PLINTH[1] + SHAFT[1], CAPITAL[0]), (PLINTH[1] + SHAFT[1] + CAPITAL[1], CAPITAL[0])]
    bm = bmesh.new()
    rings = []
    for z, width in steps:
        h = width / 2
        rings.append([bm.verts.new((x, y, z)) for x, y in ((-h, -h), (h, -h), (h, h), (-h, h))])
    for lower, upper in zip(rings, rings[1:]):
        for k in range(4):
            n = (k + 1) % 4
            bm.faces.new((lower[k], lower[n], upper[n], upper[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def cut_into_bricks(bm):
    z0 = PLINTH[1]
    z1 = PLINTH[1] + SHAFT[1]

    def shaft_edges(vertical):
        out = []
        for e in bm.edges:
            a, b = e.verts[0].co, e.verts[1].co
            if min(a.z, b.z) < z0 - 1e-4 or max(a.z, b.z) > z1 + 1e-4:
                continue
            if abs(a.x) > SHAFT[0] / 2 + 1e-4 or abs(a.y) > SHAFT[0] / 2 + 1e-4:
                continue
            if (abs(a.z - b.z) > 1e-4) == vertical:
                out.append(e)
        return out

    bmesh.ops.subdivide_edges(bm, edges=shaft_edges(True), cuts=BRICK_ROWS - 1, use_grid_fill=False)
    bmesh.ops.subdivide_edges(bm, edges=shaft_edges(False), cuts=BRICK_COLUMNS - 1, use_grid_fill=False)


def break_top(obj, rnd):
    """Boolean-difference a tilted slab from the top, plus a chipped corner."""
    cutter = bt.box("cutter", (1.2, 1.2, 1.0), (0.0, 0.0, CUT_HEIGHT + 0.5), bt.material("stone", "#9a9486"))
    cutter.rotation_euler = (math.radians(rnd.uniform(14, 22)), math.radians(rnd.uniform(-12, 12)), 0)
    chip = bt.box("chip", (0.3, 0.3, 0.6), (0.27, -0.27, 1.5), bt.material("stone", "#9a9486"))
    chip.rotation_euler = (math.radians(20), math.radians(-25), math.radians(30))
    for cutter_obj in (cutter, chip):
        mod = obj.modifiers.new("Cut", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.solver = "EXACT"
        mod.object = cutter_obj
        bt.apply_modifiers(obj)
    bpy.data.objects.remove(cutter)
    bpy.data.objects.remove(chip)


def brick_relief(obj, rnd, mats):
    """Give each vertical wall face a random brick colour and push it in or out a few millimetres."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    half = SHAFT[0] / 2 + 1e-3
    walls = [f for f in bm.faces if abs(f.normal.z) < 0.1 and PLINTH[1] <= f.calc_center_median().z
             and max(abs(f.calc_center_median().x), abs(f.calc_center_median().y)) <= half]
    for f in walls:
        f.material_index = rnd.randrange(len(mats) - 1)
    for f in bm.faces:
        if f not in walls:
            f.material_index = len(mats) - 1  # stone: plinth top, capital, broken faces
    extruded = bmesh.ops.extrude_discrete_faces(bm, faces=walls)["faces"]
    for f in extruded:
        bmesh.ops.translate(bm, vec=f.normal * rnd.uniform(*RELIEF), verts=f.verts)
    bm.to_mesh(obj.data)
    bm.free()


def build_pillar(seed):
    rnd = bt.rng(seed, 1)
    mats = [bt.material("brick_a", "#a8896c"), bt.material("brick_b", "#97795e"),
            bt.material("brick_c", "#b79a7d"), bt.material("stone", "#9a9486")]
    bm = pillar_bmesh()
    cut_into_bricks(bm)
    mesh = bpy.data.meshes.new("ruin_pillar")
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object("ruin_pillar", mesh)
    for m in mats:
        obj.data.materials.append(m)
    break_top(obj, rnd)
    brick_relief(obj, rnd, mats)
    bt.shade(obj, smooth=False)
    return obj


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    pillar = build_pillar(args.seed)
    bt.export_glb(pillar, args.out, "ruin_pillar")
