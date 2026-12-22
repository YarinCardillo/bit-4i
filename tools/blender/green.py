"""Potted foliage, a decorated fir and lamps. Blender -Y becomes the map's +Z."""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402


def turned(name, mat, profile, sides=12):
    """Revolve (height, radius) pairs from the foot to the top, including bevels."""
    angles = [math.tau * i / sides for i in range(sides)]
    verts = [(r * math.cos(a), r * math.sin(a), z) for z, r in profile for a in angles]
    faces = [list(reversed(range(sides)))]
    for start in range(0, len(verts) - sides, sides):
        for i in range(sides):
            a, b = start + i, start + (i + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    faces.append(list(range(len(verts) - sides, len(verts))))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], [face[::-1] for face in faces])
    return bt.new_object(name, mesh, mat)


def pot(mat, height, radius):
    return turned("pot", mat, [(height * z, radius * r) for z, r in [
        (0, 0.69), (0.06, 0.78), (0.86, 1), (0.97, 1), (1, 0.95), (1, 0.84), (0.91, 0.82)
    ]], sides=8)


def bud(mat, centre, radius, smooth=True, subdivisions=1):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=radius)
    mesh = bpy.data.meshes.new("bud")
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object("bud", mesh, mat)
    obj.location = centre
    bt.shade(obj, smooth=smooth)
    return obj


def clump(centre, radius, light_above):
    """A faceted blob: dark leaf, with a light cap on the faces that look up past the given normal height."""
    obj = bud(dark, centre, radius, smooth=False)
    obj.data.materials.append(light)
    for poly in obj.data.polygons:
        poly.material_index = int(poly.normal.z > light_above)
    return obj


CLUMP_COUNT = 18  # 20 triangles each: with the pot and stem, a plant stays under 500
CANOPY_CENTRE, CANOPY_HEIGHT, CANOPY_RADIUS = 1.3, 0.56, 0.25


def clumps():
    """Blobs spiralled over an upright ellipsoid; the light cap grows towards the top."""
    for i in range(CLUMP_COUNT):
        t = 2 * (i + 0.5) / CLUMP_COUNT - 1
        angle = i * math.pi * (3 - math.sqrt(5))
        ring = CANOPY_RADIUS * math.sqrt(1 - t * t) * (0.85 + 0.15 * math.sin(7 * i))
        radius = 0.135 + 0.035 * math.sin(5 * i + 1) + 0.024 * t
        yield ((ring * math.cos(angle), ring * math.sin(angle), CANOPY_CENTRE + CANOPY_HEIGHT * t), radius,
               0.15 if t > 0.5 else 0.6 if t > -0.3 else 0.85)


def potted_plant(pot_mat):
    parts = [pot(pot_mat, 0.54, 0.22), bt.cylinder("stem", 0.05, 1.1, (0, 0, 0.95), trunk, 8)]
    parts.extend(clump(*args) for args in clumps())
    return parts


SPARK_WIDTH = 0.42
SPARK_DEPTH = 0.01
SPARK_TOP = 1.16
SPARK_FORWARD = 0.075


def spark(mesh, colour):
    """Stand a flat shape (its z is the thickness) on the tree's top, in the fixed camera's image plane."""
    low = Vector(map(min, zip(*(v.co for v in mesh.vertices))))
    high = Vector(map(max, zip(*(v.co for v in mesh.vertices))))
    scale = SPARK_WIDTH / (high.x - low.x)
    centre = (low + high) / 2
    mesh.transform(Matrix.Diagonal((scale, scale, SPARK_DEPTH / (high.z - low.z), 1)) @ Matrix.Translation(-centre))

    # VIEW_FROM in camera-rig.js converted to Blender axes.
    normal = Vector((-24.0374, -21.3273, 28.4594)).normalized()
    right = Vector((0, 0, 1)).cross(normal).normalized()
    up = normal.cross(right)
    facing = Matrix((right, up, normal)).transposed().to_4x4()
    mesh.transform(facing)
    base = SPARK_TOP - max(vertex.co.z for vertex in mesh.vertices)
    forward = Vector((normal.x, normal.y, 0)).normalized() * SPARK_FORWARD
    mesh.transform(Matrix.Translation(forward + Vector((0, 0, base))))
    mesh.materials.clear()
    return bt.new_object("tree_star", mesh, bt.material("tree_star", colour))


def star():
    """A plain five-pointed star, one point up."""
    points = [((1 if i % 2 == 0 else 0.382) * math.sin(math.tau * i / 10), (1 if i % 2 == 0 else 0.382) * math.cos(math.tau * i / 10)) for i in range(10)]
    mesh = bpy.data.meshes.new("tree_star")
    verts = [(0, 0, -1), (0, 0, 1)] + [(x, y, z) for z in (-1, 1) for x, y in points]
    faces = []
    for i in range(10):
        j = (i + 1) % 10
        faces += [(0, 2 + j, 2 + i), (1, 12 + i, 12 + j), (2 + i, 2 + j, 12 + j, 12 + i)]
    mesh.from_pydata(verts, [], [face[::-1] for face in faces])
    return spark(mesh, "#F2C14E")


def christmas_tree():
    parts = [pot(gold, 0.22, 0.12), star()]
    # Flat skirts that overhang the tier below, a fat stack that narrows only under the star. Each tier's top
    # reaches 2 cm into the skirt of the next, so the tiers touch.
    tiers = [(0.21, 0.275, 4, [(0.8, 0.21)]), (0.40, 0.25, 3, [(0.8, 0.21)]),
             (0.59, 0.2, 2, [(0.85, 0.19), (0.7, 0.29), (0.25, 0.38), (0.05, 0.43)])]
    for z, r, count, upper in tiers:
        profile = [(z, 0.9 * r), (z + 0.03, r), (z + 0.08, 0.97 * r)] + [(z + h, k * r) for k, h in upper]
        parts.append(turned("boughs", dark, profile, sides=8))
        for i in range(count):
            angle = math.tau * i / count + z * 8
            centre = (0.88 * r * math.cos(angle), 0.88 * r * math.sin(angle), z + 0.095)
            parts.append(bud(gold, centre, 0.047))
    return parts


def table_lamp(shade):
    return [
        turned("stand", metal, [(0, 0.065), (0.014, 0.07), (0.024, 0.058), (0.035, 0.018),
                                (0.05, 0.014), (0.27, 0.014), (0.3, 0.033)]),
        turned("shade", shade, [(0.29, 0.099), (0.303, 0.11), (0.35, 0.103), (0.39, 0.085),
                                (0.419, 0.054), (0.43, 0.025)])
    ]


def floor_lamp():
    return [
        turned("stand", metal, [(0, 0.13), (0.012, 0.14), (0.031, 0.13), (0.043, 0.045),
                                (0.07, 0.023), (1.36, 0.023), (1.428, 0.052)]),
        turned("shade", warm, [(1.42, 0.16), (1.432, 0.17), (1.45, 0.17), (1.66, 0.123),
                               (1.68, 0.115), (1.68, 0.094), (1.64, 0.094)])
    ]


def post_lantern():
    return [
        turned("post", metal, [(0, 0.134), (0.018, 0.15), (0.052, 0.145), (0.072, 0.09),
                               (0.14, 0.069), (0.35, 0.038), (1.82, 0.033), (1.89, 0.098), (1.905, 0.098)]),
        turned("glass", amber, [(1.9, 0.078), (1.935, 0.093), (2.18, 0.112), (2.2, 0.11)]),
        turned("cap", metal, [(2.194, 0.138), (2.206, 0.15), (2.22, 0.145), (2.255, 0.028)])
    ]


def bollard():
    return [
        turned("post", metal, [(0, 0.085), (0.015, 0.096), (0.06, 0.08), (0.66, 0.08),
                               (0.685, 0.103), (0.7, 0.103)]),
        bt.cylinder("glass", 0.095, 0.16, (0, 0, 0.78), amber, 12),
        turned("cap", metal, [(0.86, 0.112), (0.868, 0.12), (0.885, 0.112), (0.9, 0.075)])
    ]


def make_materials():
    global grey, white, trunk, dark, light, gold, metal, warm, cool, amber
    grey = bt.material("pot_grey", "#475569")
    white = bt.material("pot_white", "#f1f5f9")
    trunk = bt.material("trunk", "#c2410c")
    dark = bt.material("leaf_dark", "#5a8a5c")
    light = bt.material("leaf_light", "#a8cc62")
    gold = bt.material("ornament_gold", "#eab308")
    metal = bt.material("metal_dark", "#2b3550")
    warm = bt.material("lamp_warm", "#ffd08a")
    cool = bt.material("lamp_cool", "#eef4ff")
    amber = bt.material("lamp_amber", "#ffd77a")


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    make_materials()
    for name, parts in {
        "potted_plant": potted_plant(grey), "potted_plant_small": potted_plant(white), "christmas_tree": christmas_tree(),
        "floor_lamp": floor_lamp(),
        "desk_lamp": table_lamp(cool), "shelf_lamp": table_lamp(warm),
        "post_lantern": post_lantern(), "bollard": bollard()
    }.items():
        obj = bt.join(parts, name)
        bt.drop_to_floor(obj)
        bt.export_glb(obj, args.out, name)
        bpy.data.objects.remove(obj)
