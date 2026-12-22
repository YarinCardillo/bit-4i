"""Soft seating, tables, tiered steps, phone booths and acoustic dividers.

blender -b --factory-startup --python tools/blender/seating.py -- --out <dir>
"""
import math
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

BEVEL = 0.008
SIDES = (-1, 1)


def _slab(name, size, center, mat, radius):
    # Compress the bevel vertically: a broad corner in plan, a slim lip in profile.
    w, d, h = size
    obj = bt.box(name, (w, d, 3 * radius), center, mat, radius, 3)
    obj.scale.z = h / (3 * radius)
    return obj


def _sofa(fabric):
    parts = [
        bt.box("plinth", (1.42, 0.61, 0.09), (0, 0, 0.045), fabric, 0.025),
        bt.box("base", (1.58, 0.73, 0.21), (0, 0, 0.175), fabric, 0.065),
        bt.box("back", (1.55, 0.13, 0.53), (0, 0.31, 0.5), fabric, 0.06),
    ]
    for side in SIDES:
        x = side * 0.30
        parts.append(bt.box("arm", (0.21, 0.76, 0.51), (side * 0.695, 0, 0.395), fabric, 0.095, 3))
        parts.append(bt.box("seat", (0.596, 0.57, 0.17), (x, -0.099, 0.345), fabric, 0.078, 3))
        pillow = bt.box("pillow", (0.598, 0.21, 0.47), (x, 0.207, 0.60), fabric, 0.098, 3)
        pillow.rotation_euler.x = math.radians(-10)
        parts.append(pillow)
    return parts


def _beanbag(fabric):
    # Sweep from the floor over the slumped rim into a hollow seat. The rear rises
    # into a backrest and the soft folds fade out towards the centre.
    rings = [(0.245, 0, 0), (0.326, 0.05, 0), (0.36, 0.16, 0), (0.35, 0.27, 0.06),
             (0.31, 0.345, 0.20), (0.26, 0.37, 0.27), (0.215, 0.35, 0.20),
             (0.17, 0.315, 0.055), (0.09, 0.295, 0)]
    count = 24
    vertices, faces = [], []
    for row, (radius, height, lift) in enumerate(rings):
        for i in range(count):
            angle = i * math.tau / count
            fold = math.sin(6 * angle + row * 0.27)
            r = radius * (1 + 0.035 * fold)
            rear = ((1 + math.sin(angle)) / 2) ** 2
            vertices.append((r * math.cos(angle), r * math.sin(angle), height + lift * (rear + 0.04 * fold)))
            if row:
                a = row * count + i
                b = row * count + (i + 1) % count
                faces.append((a - count, b - count, b, a))
    faces.append(tuple(reversed(range(count))))
    faces.append(tuple(range(len(vertices) - count, len(vertices))))
    mesh = bpy.data.meshes.new("beanbag")
    mesh.from_pydata(vertices, [], faces)
    obj = bt.new_object("fabric", mesh, fabric)
    bt.shade(obj, smooth=True)
    return [obj]


def _table(width, depth, finish):
    parts = [_slab("top", (width, depth, 0.06), (0, 0, 0.73), finish, 0.13)]
    for side in SIDES:
        for end in SIDES:
            leg = bt.cylinder("leg", 0.04, 0.72, (side * (width / 2 - 0.13), end * (depth / 2 - 0.12), 0.36),
                              finish, 10, BEVEL, 1)
            leg.rotation_euler = (end * 0.09, -side * 0.1, 0)
            parts.append(leg)
    return parts


def _panel_table(width, depth, top, base):
    # Same footprint as the box desk it replaces: a top on two full-depth side panels.
    parts = [_slab("top", (width, depth, 0.06), (0, 0, 0.74), top, 0.05)]
    for side in SIDES:
        parts.append(bt.box("panel", (0.06, depth - 0.08, 0.71), (side * (width / 2 - 0.06), 0, 0.355), base, 0.01, 1))
    return parts


def _cafe_chair(seat):
    back = bt.box("back", (0.42, 0.065, 0.395), (0, 0.17, 0.65), seat, 0.03, 3)
    back.rotation_euler.x = math.radians(-8)
    parts = [_slab("seat", (0.42, 0.42, 0.062), (0, 0, 0.445), seat, 0.075), back]
    for side in SIDES:
        for end in SIDES:
            leg = bt.cylinder("leg", 0.02, 0.43, (side * 0.15, end * 0.15, 0.215), seat, 8, 0.005, 1)
            leg.rotation_euler = (end * 0.12, -side * 0.1, 0)
            parts.append(leg)
    return parts


def _pedestal(radius, height, foot_radius, white):
    return [
        bt.cylinder("top", radius, 0.055, (0, 0, height - 0.0275), white, 24, 0.018, 3),
        bt.cylinder("stem", 0.037, height - 0.08, (0, 0, height / 2 - 0.01), white, 12, BEVEL),
        bt.cylinder("foot", foot_radius, 0.04, (0, 0, 0.02), white, 20, 0.015),
    ]


def _bleachers(wood):
    parts = []
    for row in range(3):
        depth = 2.25 - row * 0.75
        y, z = row * 0.375, row * 0.36
        parts.append(bt.box("riser", (4.34, depth - 0.06, 0.30), (0, y + 0.02, z + 0.15), wood, 0.03))
        parts.append(_slab("tread", (4.4, depth, 0.06), (0, y, z + 0.33), wood, 0.09))
    return parts


def _divider(white, teal, blue, grey):
    parts = [bt.box("rail", (1.82, 0.06, 0.06), (0, 0, 1.655), white, 0.02, 1)]
    for side in SIDES:
        parts.append(bt.box("upright", (0.06, 0.06, 1.65), (side * 0.88, 0, 0.84), white, 0.015, 1))
        parts.append(bt.box("foot", (0.12, 0.52, 0.04), (side * 0.88, 0, 0.02), white, 0.015, 1))
    for col in range(4):
        x = -0.6 + col * 0.4
        parts.append(bt.box("cord", (0.018, 0.018, 1.2), (x, 0, 1.04), white))
        for row in range(3):
            mat = (white, teal, blue, grey)[(col + 2 * row) % 4]
            pad = bt.cylinder("pad", 0.18, 0.08, (x, 0, 0.44 + row * 0.42), mat, 12, 0.025, 1)
            pad.rotation_euler.x = math.pi / 2
            parts.append(pad)
    return parts


FROST_TILE_METRES = 4  # patterns.js: the frost texture repeats every 4 m, one band a metre


def _frost_uvs(obj):
    """Count the frost texture in tiles of metres, as the glass walls do: V up the pane, U along it."""
    uv = (obj.data.uv_layers.active or obj.data.uv_layers.new()).data
    for polygon in obj.data.polygons:
        along_x = abs(polygon.normal.y) > .5
        for i in polygon.loop_indices:
            x, y, z = obj.location + obj.data.vertices[obj.data.loops[i].vertex_index].co
            uv[i].uv = ((x if along_x else y) / FROST_TILE_METRES, z / FROST_TILE_METRES)
    return obj


def _booth(white, frosted, glass):
    parts = [
        _slab("floor", (1.22, 1.22, 0.06), (0, 0, 0.03), white, 0.09),
        _slab("roof", (1.22, 1.22, 0.10), (0, 0, 2.07), white, 0.09),
        bt.box("back", (1.20, 0.08, 2), (0, 0.56, 1.04), white, 0.035),
        _slab("desk", (0.88, 0.42, 0.05), (0, 0.32, 0.96), white, 0.065),
        _frost_uvs(bt.box("door", (1.08, 0.025, 1.98), (0, -0.55, 1.04), glass)),
        bt.box("handle", (0.05, 0.055, 0.45), (0.42, -0.58, 1.04), white, 0.02),
    ]
    for side in SIDES:
        parts.append(bt.box("front", (0.08, 0.09, 2), (side * 0.56, -0.55, 1.04), white, 0.035))
        parts.append(_frost_uvs(bt.box("window", (0.035, 1.06, 1.98), (side * 0.56, 0, 1.04), frosted)))
    return parts


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    white = bt.material("white_furn", "#f1f5f9")
    burgundy = bt.material("cushion_burgundy", "#881d3a")
    models = {
        "sofa": _sofa(bt.material("leather_black", "#27272a")),
        "sofa_burgundy": _sofa(burgundy),
        "beanbag": _beanbag(bt.material("pouf_blue", "#1d4ed8")),
        "meeting_table": _panel_table(2.4, 1, bt.material("desk_top", "#ede6d6"), bt.material("metal_grey", "#64748b", 0.5)),
        "cafe_table": _table(2, 0.95, white),
        "cafe_chair": _cafe_chair(bt.material("chair_grey", "#71717a")),
        "round_table": _pedestal(0.425, 0.755, 0.22, white),
        "stool": _pedestal(0.17, 0.67, 0.15, white),
        # Named trunk: organic.js maps that name to the shared bleacherWood, which follows the time-of-day palette.
        "bleachers": _bleachers(bt.material("trunk", "#c49a6c")),
        "bleacher_cushion": [_slab("cushion", (0.52, 0.54, 0.08), (0, 0, 0.04), burgundy, 0.115)],
        "bubble_divider": _divider(white, bt.material("bubble_teal", "#4ecdc4"),
                                 bt.material("bubble_blue", "#60a5fa"), bt.material("alu_frame", "#94a3b8", 0.5)),
        "phone_booth": _booth(white, bt.material("frosted", "#cfe4f2"), bt.material("glass_ext", "#93c5fd")),
    }
    for name, parts in models.items():
        # The two booth windows stay objects of their own: the glass sorter orders whole meshes.
        window_parts = [p for p in parts if p.name.startswith("window")] if name == "phone_booth" else []
        windows = [bt.join([p], "window") for p in window_parts]
        obj = bt.join([p for p in parts if p not in window_parts], name)
        bt.drop_to_floor(obj, *windows)
        if windows:
            # The renderer merges glass with the window boxes, which have a UV attribute.
            for o in (obj, *windows):
                if not o.data.uv_layers:
                    o.data.uv_layers.new()
        bt.export_glb([obj, *windows], args.out, name)
        for o in (obj, *windows):
            bpy.data.objects.remove(o)
