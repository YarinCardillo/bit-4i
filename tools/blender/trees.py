"""Two trees and a bush: a displaced trunk, and a crown of merged spheres that is voxel remeshed,
displaced and decimated, with normals pointing out from the crown centre (round toon shading).

blender -b --factory-startup --python tools/blender/trees.py -- --out <dir> [--seed N]
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector, noise

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402
from leaf_cards import build_cards, tree_cards  # noqa: E402

TRUNK_RINGS = 7
TRUNK_SIDES = 8
TRUNK_TRIANGLES = 90
CROWN_VOXEL = 0.09
CROWN_DISPLACE = 0.07
CROWN_DISPLACE_SCALE = 2.6
ROOT_FLARE = 0.5
TAPER = 0.45
# name: (trunk height, trunk radius, crown sphere count, crown spread, sphere radius range, crown triangles)
# A trunk height of 0 means no trunk: the bush.
PLANTS = {
    "tree_1": (1.25, 0.13, 5, 0.38, (0.4, 0.6), 380),
    "tree_2": (0.95, 0.11, 4, 0.5, (0.45, 0.62), 320),
    "bush": (0.0, 0.0, 3, 0.2, (0.25, 0.34), 160),
}


def trunk(rnd, height, radius, wood):
    bm = bmesh.new()
    rings = []
    for i in range(TRUNK_RINGS):
        t = i / (TRUNK_RINGS - 1)
        r = radius * (1.0 + ROOT_FLARE * max(0.0, 1.0 - t / 0.2)) * (1.0 - TAPER * t)
        rings.append([bm.verts.new((math.cos(a) * r, math.sin(a) * r, t * height))
                      for a in (math.tau * k / TRUNK_SIDES for k in range(TRUNK_SIDES))])
    for lower, upper in zip(rings, rings[1:]):
        for k in range(TRUNK_SIDES):
            n = (k + 1) % TRUNK_SIDES
            bm.faces.new((lower[k], lower[n], upper[n], upper[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("trunk")
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object("trunk", mesh, wood)
    offset = Vector((rnd.uniform(-40, 40), rnd.uniform(-40, 40), rnd.uniform(-40, 40)))
    # Woody displacement: noise stretched along the trunk so the lumps run lengthwise.
    for v in obj.data.vertices:
        if v.co.x == 0 and v.co.y == 0:
            continue
        sample = Vector((v.co.x * 9, v.co.y * 9, v.co.z * 2.5)) + offset
        radial = Vector((v.co.x, v.co.y, 0)).normalized()
        v.co += radial * noise.fractal(sample, 0.5, 2.0, 3) * radius * 0.35
    bt.decimate_to(obj, TRUNK_TRIANGLES)
    return obj


def crown(rnd, centre, count, spread, radius_range, target, leaf_mats):
    spheres = []
    for i in range(count):
        angle = math.tau * i / count + rnd.uniform(-0.4, 0.4)
        offset = Vector((math.cos(angle) * spread * rnd.uniform(0.5, 1.0),
                         math.sin(angle) * spread * rnd.uniform(0.5, 1.0), rnd.uniform(-0.15, 0.25)))
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=rnd.uniform(*radius_range))
        mesh = bpy.data.meshes.new("sphere")
        bm.to_mesh(mesh)
        bm.free()
        sphere = bt.new_object("sphere", mesh)
        sphere.location = centre + (Vector((0, 0, 0.1)) if i == 0 else offset)
        spheres.append(sphere)
    obj = bt.join(spheres, "crown")
    bt.remesh(obj, CROWN_VOXEL)  # the voxel pass fuses the overlapping spheres into one volume
    noise_offset = Vector((rnd.uniform(-40, 40), rnd.uniform(-40, 40), rnd.uniform(-40, 40)))
    bt.noise_displace(obj, CROWN_DISPLACE, CROWN_DISPLACE_SCALE, noise_offset)
    bt.decimate_to(obj, target)
    for m in leaf_mats:
        obj.data.materials.append(m)
    zs = [p.center.z for p in obj.data.polygons]
    low, high = min(zs), max(zs)
    for p in obj.data.polygons:  # darker below, lit on top
        t = (p.center.z - low) / (high - low)
        p.material_index = 0 if t < 0.3 else 1 if t < 0.7 else 2
    return obj


def set_crown_normals(obj, crown_slots, crown_centre):
    """Crown loops point away from the crown centre; trunk loops keep their face normal (flat)."""
    mesh = obj.data
    bt.shade(obj, smooth=True)
    normals = [None] * len(mesh.loops)
    for poly in mesh.polygons:
        for i in poly.loop_indices:
            if poly.material_index in crown_slots:
                normals[i] = (mesh.vertices[mesh.loops[i].vertex_index].co - crown_centre).normalized()
            else:
                normals[i] = poly.normal
    mesh.normals_split_custom_set(normals)


def build_plant(name, spec, seed, mats):
    trunk_h, trunk_r, count, spread, radius_range, target = spec
    rnd = bt.rng(seed, sum(map(ord, name)))
    centre = Vector((0, 0, trunk_h + 0.25 if trunk_h else 0.2))
    leaf_mats = [mats["leaf_dark"], mats["leaf"], mats["leaf_light"]]
    crown_obj = crown(rnd, centre, count, spread, radius_range, target, leaf_mats)
    crown_centre = sum((v.co for v in crown_obj.data.vertices), Vector()) / len(crown_obj.data.vertices)
    parts = [crown_obj]
    if trunk_h:
        parts.insert(0, trunk(rnd, trunk_h + 0.3, trunk_r, mats["wood"]))
    obj = bt.join(parts, name)
    first_leaf_slot = 1 if trunk_h else 0  # bt.join lists the trunk's wood slot first
    set_crown_normals(obj, range(first_leaf_slot, first_leaf_slot + 3), crown_centre)
    return obj


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    mats = {"wood": bt.material("wood", "#7c5a3a"), "leaf_dark": bt.material("leaf_dark", "#15803d"),
            "leaf": bt.material("leaf", "#22a455"), "leaf_light": bt.material("leaf_light", "#4ade80")}
    for plant_name, plant_spec in PLANTS.items():
        plant = build_plant(plant_name, plant_spec, args.seed, mats)
        parts = [plant]
        if plant_name == "tree_1":
            # Keep the existing tree for all copies. The roof selects the cards for one placement.
            leaves = {i for i, mat in enumerate(plant.data.materials) if mat.name.startswith("leaf")}
            indices = {index for face in plant.data.polygons if face.material_index in leaves for index in face.vertices}
            vertices = [tuple(plant.data.vertices[index].co) for index in sorted(indices)]
            centre = tuple((min(axis) + max(axis)) / 2 for axis in zip(*vertices))
            parts.append(build_cards(tree_cards(centre, vertices, args.seed)))
        bt.export_glb(parts, args.out, plant_name)
        for part in parts:
            bpy.data.objects.remove(part)
