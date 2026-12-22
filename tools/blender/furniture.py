"""Bevelled office furniture at the sizes of the map kinds: desk, chair, monitor, shelf.

blender -b --factory-startup --python tools/blender/furniture.py -- --out <dir>
"""
import math
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

BEVEL = 0.008
BEVEL_SEGMENTS = 2
DESK_WIDTH, DESK_DEPTH, DESK_TOP_Y = 1.55, 0.78, 0.76
SHELF_WIDTH, SHELF_DEPTH, SHELF_HEIGHT = 0.9, 0.32, 1.8
CHAIR_SEAT_Y = 0.45


def mats():
    return {
        "desk_top": bt.material("desk_top", "#ede6d6"),
        "metal_grey": bt.material("metal_grey", "#64748b", 0.5),
        "metal_dark": bt.material("metal_dark", "#1e293b", 0.5),
        "chair_black": bt.material("chair_black", "#18181b"),
        "screen": bt.material("screen", "#0b3b4a", 0.3, emission=1.0),
        "wood": bt.material("wood", "#c49a6c"),
        "book_red": bt.material("book_red", "#b91c1c"),
        "book_blue": bt.material("book_blue", "#2563eb"),
        "book_green": bt.material("book_green", "#15803d"),
        "book_cream": bt.material("book_cream", "#e7e0cc"),
    }


def build_desk(m, width=DESK_WIDTH, depth=DESK_DEPTH):
    top_t = 0.05
    # Seat the legs inside the top so the solid union has a volume to cut at their join.
    leg_h = DESK_TOP_Y - top_t + 0.002
    parts = [
        bt.box("top", (width, depth, top_t), (0, 0, DESK_TOP_Y - top_t / 2), m["desk_top"], 0.012, 3),
        bt.box("leg_l", (0.06, depth - 0.08, leg_h), (-width / 2 + 0.06, 0, leg_h / 2), m["metal_grey"], BEVEL, BEVEL_SEGMENTS),
        bt.box("leg_r", (0.06, depth - 0.08, leg_h), (width / 2 - 0.06, 0, leg_h / 2), m["metal_grey"], BEVEL, BEVEL_SEGMENTS),
        bt.box("bar", (width - 0.14, 0.06, 0.05), (0, depth / 2 - 0.1, 0.66), m["metal_grey"], BEVEL, BEVEL_SEGMENTS),
    ]
    desk = finish([bt.union(parts[0], parts[1:])], "desk")
    bt.open_underside(desk)
    return desk


def chair_base(angles, material):
    arm_length, half_width = 0.25, 0.0225
    half_step = math.tau / (2 * len(angles))
    joint_radius = half_width / math.sin(half_step)
    outline = []
    for angle in angles:
        dx, dy = math.cos(angle), math.sin(angle)
        outline.extend([
            (arm_length * dx + half_width * dy, arm_length * dy - half_width * dx),
            (arm_length * dx - half_width * dy, arm_length * dy + half_width * dx),
            (joint_radius * math.cos(angle + half_step), joint_radius * math.sin(angle + half_step)),
        ])
    count = len(outline)
    base = list(range(count))
    top = list(range(count, 2 * count))
    walls = [(i, (i + 1) % count, (i + 1) % count + count, i + count) for i in base]
    mesh = bpy.data.meshes.new("five_star")
    mesh.from_pydata([(x, y, z) for z in (0.05, 0.08) for x, y in outline], [],
                     [base[::-1], top, *walls])
    obj = bt.new_object("five_star", mesh, material)
    bt.add_bevel(obj, 0.006, BEVEL_SEGMENTS)
    return obj


def build_chair(m):
    angles = [math.radians(72 * i + 90) for i in range(5)]
    parts = [chair_base(angles, m["chair_black"])]
    for i, angle in enumerate(angles):
        foot = bt.cylinder(f"caster{i}", 0.022, 0.04, (math.cos(angle) * 0.235, math.sin(angle) * 0.235, 0.02), m["metal_dark"], 8)
        parts.append(foot)
    # The lift keys into the bevelled hub; its buried cap cannot duplicate the top surface.
    parts.append(bt.cylinder("lift", 0.035, 0.344, (0, 0, 0.248), m["metal_dark"], 8))
    parts.append(bt.box("seat", (0.46, 0.46, 0.07), (0, -0.01, CHAIR_SEAT_Y), m["chair_black"], 0.03, 3))
    parts.append(bt.box("back", (0.44, 0.06, 0.48), (0, 0.2, 0.72), m["chair_black"], 0.025, 3))
    for side in (-1, 1):
        parts.append(bt.box(f"rest{side}", (0.05, 0.26, 0.04), (side * 0.24, -0.03, 0.62), m["metal_dark"], 0.01, BEVEL_SEGMENTS))
        parts.append(bt.box(f"post{side}", (0.03, 0.03, 0.14), (side * 0.24, 0.07, 0.55), m["metal_dark"], 0.006, BEVEL_SEGMENTS))
    return finish(parts, "chair")


def build_monitor(m, ultrawide=False):
    width = 0.86 if ultrawide else 0.58
    height = 0.38 if ultrawide else 0.35
    bottom = 0.16
    parts = [
        bt.box("base", (0.24, 0.18, 0.02), (0, 0, 0.01), m["metal_dark"], 0.006, BEVEL_SEGMENTS),
        bt.box("neck", (0.05, 0.05, 0.2), (0, 0.04, 0.11), m["metal_dark"], 0.008, BEVEL_SEGMENTS),
        bt.box("panel", (width, 0.04, height), (0, 0.04, bottom + height / 2), m["chair_black"], 0.01, 3),
        bt.box("screen", (width - 0.05, 0.004, height - 0.05), (0, 0.04 - 0.02 - 0.0005, bottom + height / 2), m["screen"]),
    ]
    return finish(parts, "monitor_wide" if ultrawide else "monitor")


def build_shelf(m, seed):
    rnd = bt.rng(seed, 4)
    t, w, d, h = 0.03, SHELF_WIDTH, SHELF_DEPTH, SHELF_HEIGHT
    parts = [
        bt.box("side_l", (t, d, h), (-w / 2 + t / 2, 0, h / 2), m["wood"], BEVEL, BEVEL_SEGMENTS),
        bt.box("side_r", (t, d, h), (w / 2 - t / 2, 0, h / 2), m["wood"], BEVEL, BEVEL_SEGMENTS),
        bt.box("back", (w - 2 * t, 0.012, h - 0.04), (0, d / 2 - 0.006, h / 2), m["wood"]),
    ]
    levels = [0.05, 0.40, 0.75, 1.10, 1.45, h - t / 2]
    book_mats = [m["book_red"], m["book_blue"], m["book_green"], m["book_cream"]]
    for i, z in enumerate(levels):
        parts.append(bt.box(f"board{i}", (w - 2 * t, d - 0.012, t), (0, -0.006, z), m["wood"], BEVEL, BEVEL_SEGMENTS))
        if i in (1, 3):  # books stand on these two boards
            x = -w / 2 + t + 0.03
            while x < w / 2 - t - 0.08:
                bw = rnd.uniform(0.025, 0.05)
                bh = rnd.uniform(0.22, 0.31)
                parts.append(bt.box(f"book{i}_{len(parts)}", (bw, d - 0.1, bh), (x + bw / 2, -0.02, z + t / 2 + bh / 2),
                                    rnd.choice(book_mats)))
                x += bw + 0.004
    return finish(parts, "shelf")


def finish(parts, name):
    obj = bt.join(parts, name)
    bt.shade(obj, smooth=False)
    return obj


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    m = mats()
    for build in (lambda: build_desk(m), lambda: build_chair(m), lambda: build_monitor(m),
                  lambda: build_monitor(m, ultrawide=True), lambda: build_shelf(m, args.seed)):
        obj = build()
        bt.export_glb(obj, args.out, obj.name)
        bpy.data.objects.remove(obj)
