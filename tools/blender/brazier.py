"""The courtyard brazier and the curved stone-and-oak benches that ring it.

blender -b --factory-startup --python tools/blender/brazier.py -- --out <dir>
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402
from green import turned  # noqa: E402

SIDES = 8  # octagonal, so the outline pass draws a few clean facets, not a smooth blur
# Bench ring (metres): inner and outer radius, half the angle of one segment. The map places each
# segment so its footprint centre stands FIRE_RING from the fire (src/scene/roof-props.js).
RING_INNER, RING_OUTER, HALF_ARC = 1.55, 2.0, math.radians(35)
ARC_STEPS = 6
SEAT_TOP, SEAT_THICKNESS = 0.44, 0.07


def arc_prism(name, mat, inner, outer, bottom, top, chamfer, centre_y):
    """A ring sector around (0, centre_y), its front (the concave side) facing -Y, top edges chamfered."""
    section = [(inner, bottom), (outer, bottom), (outer, top - chamfer), (outer - chamfer, top),
               (inner + chamfer, top), (inner, top - chamfer)]
    verts, faces = [], []
    for step in range(ARC_STEPS + 1):
        angle = -HALF_ARC + 2 * HALF_ARC * step / ARC_STEPS
        for r, z in section:
            verts.append((r * math.sin(angle), centre_y + r * math.cos(angle), z))
    n = len(section)
    for step in range(ARC_STEPS):
        for i in range(n):
            a, b = step * n + i, step * n + (i + 1) % n
            faces.append((a, a + n, b + n, b))
    faces.append(tuple(reversed(range(n))))
    faces.append(tuple(range(ARC_STEPS * n, ARC_STEPS * n + n)))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    return bt.new_object(name, mesh, mat)


def fire_bench(stone, oak):
    # The arc's centre sits behind the front (-Y in Blender, +Z on the map) so the seat curves round the fire.
    centre_y = -(RING_OUTER + RING_INNER * math.cos(HALF_ARC)) / 2
    plinth = arc_prism("plinth", stone, RING_INNER + 0.07, RING_OUTER - 0.07, 0, SEAT_TOP - SEAT_THICKNESS, 0.03, centre_y)
    seat = arc_prism("seat", oak, RING_INNER, RING_OUTER, SEAT_TOP - SEAT_THICKNESS, SEAT_TOP, 0.035, centre_y)
    return [plinth, seat]


def coal(mat, centre, radius, seed):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=radius)
    bmesh.ops.scale(bm, vec=(1, 1, 0.7), verts=bm.verts)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0),
                     matrix=Matrix.Rotation(seed * 1.7, 3, "Z"))
    mesh = bpy.data.meshes.new("coal")
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object("coal", mesh, mat)
    obj.location = centre
    return obj


def brazier(stone, iron, coal_mat):
    parts = [
        # Stone pedestal: a broad octagonal foot, a stout shaft and a collar under the bowl.
        turned("pedestal", stone, [(0, 0.44), (0.12, 0.44), (0.16, 0.40), (0.21, 0.23), (0.42, 0.18),
                                   (0.46, 0.25), (0.52, 0.25)], SIDES),
        # A deep iron bowl, flaring out to a wide mouth: the dark band under the lit rim.
        turned("bowl", iron, [(0.50, 0.17), (0.56, 0.32), (0.68, 0.47), (0.82, 0.56), (0.96, 0.59)], SIDES),
        # A thick flat stone rim on the bowl: the fire lights its top, as on his brazier. Inside it, the coal bed.
        turned("rim", stone, [(0.95, 0.60), (0.97, 0.62), (1.01, 0.62), (1.03, 0.60), (1.03, 0.47),
                              (0.99, 0.45)], SIDES),
    ]
    # Small dark coals sunk in the bowl: only their tops show through the glowing bed the map draws at 1.0 m.
    rng = bt.rng(7, 3)
    for i in range(10):
        angle = math.tau * i / 10 + rng.uniform(-0.2, 0.2)
        reach = 0.3 if i % 2 else 0.17
        parts.append(coal(coal_mat, (reach * math.cos(angle), reach * math.sin(angle), 0.99), rng.uniform(0.045, 0.06), i))
    return parts


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    stone = bt.material("stone", "#9a9486")
    oak = bt.material("oak", "#dda05e")
    iron = bt.material("metal_dark", "#2b3550", 0.5)
    coal_mat = bt.material("coal", "#241c1a")
    for name, parts in {"brazier": brazier(stone, iron, coal_mat), "fire_bench": fire_bench(stone, oak)}.items():
        obj = bt.join(parts, name)
        bt.drop_to_floor(obj)
        bt.export_glb(obj, args.out, name)
        bpy.data.objects.remove(obj)
