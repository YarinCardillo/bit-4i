"""The furniture of the roof garden: pergola, air-conditioning units and their screen, benches, loungers,
parasols, the piazza kiosk, signs and the lawn objects. Blender -Y becomes the map's +Z.

blender -b --factory-startup --python tools/blender/roof_props.py -- --out <dir>

Chunky forms in the manner of t3ssel8r's stone blocks: few large parts, a two art pixel chamfer on every
edge so the outline pass draws a light top lip, slabs stacked a little offset rather than flush.
"""
import math
import os
import sys

import bmesh
import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

SIDES = (-1, 1)
CHAMFER = 0.03
# The pergola is built at the frame of the bundled plan; the map stretches it to the frame it gets.
PERGOLA_WIDTH, PERGOLA_DEPTH, PERGOLA_HEIGHT = 9.6, 11.1, 2.8
AC_PLINTH = 8.4
SCREEN_LENGTH, SCREEN_HEIGHT = 8.4, 2.3


def block(name, size, center, mat, chamfer=CHAMFER):
    """A box with one flat chamfer on every edge: 44 triangles, a lit lip on top."""
    return bt.box(name, size, center, mat, min(chamfer, min(size) / 2.5), 1)


def turned(name, mat, profile, sides=8):
    """Revolve (height, radius) pairs from the foot to the top."""
    angles = [math.tau * (i + 0.5) / sides for i in range(sides)]
    verts = [(r * math.cos(a), r * math.sin(a), z) for z, r in profile for a in angles]
    faces = [list(reversed(range(sides)))]
    for start in range(0, len(verts) - sides, sides):
        for i in range(sides):
            a, b = start + i, start + (i + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    faces.append(list(range(len(verts) - sides, len(verts))))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    return bt.new_object(name, mesh, mat)


def clump(centre, radius, dark, light, light_above=0.35, squash=1.0):
    """A faceted leaf blob (20 triangles): dark leaf, light cap on the faces that look up."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=radius)
    mesh = bpy.data.meshes.new("clump")
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object("clump", mesh, dark)
    obj.data.materials.append(light)
    for poly in obj.data.polygons:
        poly.material_index = int(poly.normal.z > light_above)
    obj.location = centre
    obj.scale.z = squash
    return obj


def plank(name, length, width, height, center, mat, along="x", tilt=0.0):
    size = (length, width, height) if along == "x" else (width, length, height)
    obj = block(name, size, center, mat, min(CHAMFER, height / 3))
    if tilt:
        obj.rotation_euler[0 if along == "x" else 1] = tilt
    return obj


# Pergola ---------------------------------------------------------------------------------------------

def tail_cut(name, size, center, mat, cut, chamfer):
    """A timber along x whose ends are cut back underneath (a sloped tail), so it reads as sawn wood, not a tube."""
    obj = bt.box(name, size, center, mat)
    half = size[0] / 2
    for v in obj.data.vertices:
        if v.co.z < 0:
            v.co.x *= (half - cut) / half
    bt.add_bevel(obj, chamfer, 1)
    return obj


def weathered(obj, m):
    """Weathered timber: grey-brown, with a warmer tone on the faces that look up (the lit top lip)."""
    obj.data.materials.clear()
    obj.data.materials.append(m["timber"])
    obj.data.materials.append(m["timber_top"])
    return obj


def mark_tops(obj):
    # After the bevel is baked: faces that look up take the warm material.
    bt.apply_modifiers(obj)
    for poly in obj.data.polygons:
        poly.material_index = int(poly.normal.z > 0.6)
    return obj



def pergola(m):
    """Chunky timber on stacked stone: posts on three offset plinth slabs, deep beams and six heavy rafters."""
    w, d, h = PERGOLA_WIDTH / 2, PERGOLA_DEPTH / 2, PERGOLA_HEIGHT
    parts = []
    for x in SIDES:
        for y in SIDES:
            px, py = x * w, y * d
            parts.append(block("plinth", (0.8, 0.8, 0.24), (px, py, 0.12), m["stone"], 0.06))
            mid = block("plinth", (0.66, 0.66, 0.22), (px, py, 0.35), m["stone"], 0.06)
            mid.rotation_euler.z = math.radians(6 * x * y)
            parts.append(mid)
            parts.append(block("plinth", (0.56, 0.56, 0.16), (px, py, 0.54), m["stone"], 0.05))
            parts.append(mark_tops(weathered(block("post", (0.4, 0.4, h - 0.74), (px, py, 0.62 + (h - 0.74) / 2), m["oak"], 0.05), m)))
            parts.append(mark_tops(weathered(block("capital", (0.52, 0.52, 0.12), (px, py, h - 0.06), m["oak"], 0.035), m)))
        beam = tail_cut("beam", (2 * d + 1.0, 0.42, 0.48), (0, 0, 0), m["oak"], 0.3, 0.04)
        beam.rotation_euler.z = math.pi / 2
        beam.location = (x * w, 0, h + 0.24)
        parts.append(mark_tops(weathered(beam, m)))
    count = 6
    for i in range(count):
        y = -d + 0.2 + (2 * d - 0.4) * i / (count - 1)
        parts.append(mark_tops(weathered(tail_cut("rafter", (2 * w + 1.0, 0.28, 0.32), (0, y, h + 0.64), m["oak"], 0.22, 0.03), m)))
    return parts


# Air conditioning ---------------------------------------------------------------------------------

def ac_unit(m):
    parts = [
        block("rail", (0.14, 0.86, 0.12), (-0.7, 0, 0.06), m["metal_dark"], 0.02),
        block("rail", (0.14, 0.86, 0.12), (0.7, 0, 0.06), m["metal_dark"], 0.02),
        block("casing", (1.8, 0.9, 1.08), (0, 0, 0.12 + 0.54), m["steel"], 0.07),
        block("lid", (1.86, 0.96, 0.08), (0, 0, 1.24), m["steel"], 0.03),
    ]
    for x in (-0.44, 0.44):
        parts.append(turned("fan_ring", m["metal_dark"], [(1.27, 0.36), (1.32, 0.38), (1.32, 0.31), (1.29, 0.3)], 12))
        parts[-1].location.x = x
        parts.append(turned("fan_hub", m["metal_grey"], [(1.27, 0.1), (1.33, 0.09), (1.34, 0.0)], 8))
        parts[-1].location.x = x
    # A dark louvred face on the front with three steel ribs, and a pipe stub on the east end.
    parts.append(block("grille", (1.5, 0.04, 0.8), (0, -0.46, 0.68), m["metal_dark"], 0.015))
    for z in (0.44, 0.68, 0.92):
        parts.append(block("rib", (1.52, 0.06, 0.06), (0, -0.49, z), m["steel"], 0.015))
    pipe = bt.cylinder("pipe", 0.05, 0.24, (0.98, 0.15, 0.4), m["metal_grey"], 6)
    pipe.rotation_euler.y = math.pi / 2
    parts.append(pipe)
    return parts


def ac_screen(m):
    """A louvred timber screen along x: posts, tilted slats, a cap rail. Faces -Y (the map's south)."""
    half = SCREEN_LENGTH / 2
    parts = []
    for x in (-half, -half / 3, half / 3, half):
        parts.append(block("post", (0.14, 0.14, SCREEN_HEIGHT), (x, 0, SCREEN_HEIGHT / 2), m["oak"], 0.03))
    z = 0.28
    while z < SCREEN_HEIGHT - 0.1:
        slat = block("slat", (SCREEN_LENGTH - 0.1, 0.26, 0.06), (0, 0, z), m["beech"], 0.02)
        slat.rotation_euler.x = math.radians(-35)
        parts.append(slat)
        z += 0.22
    parts.append(block("cap", (SCREEN_LENGTH + 0.12, 0.2, 0.08), (0, 0, SCREEN_HEIGHT + 0.04), m["oak"], 0.03))
    return parts


def ac_plinth(m):
    return [block("pad", (AC_PLINTH, AC_PLINTH, 0.2), (0, 0, 0.1), m["stone"], 0.05)]


def hedge(m):
    """A clipped hedge block 1.2 m each way: a soft dark core with a lighter lumpy top."""
    parts = [block("core", (1.1, 1.0, 0.9), (0, 0, 0.45), m["leaf_dark"], 0.18)]
    for i, (x, y) in enumerate([(-0.35, -0.25), (0.3, -0.3), (-0.3, 0.3), (0.35, 0.25), (0, 0)]):
        parts.append(clump((x, y, 0.92 + 0.04 * (i % 2)), 0.36, m["leaf_dark"], m["leaf"], 0.2, 0.7))
    for x in (-0.45, 0.45):
        parts.append(clump((x, -0.38, 0.5), 0.3, m["leaf_dark"], m["leaf"], 0.6))
    return parts


# Benches, loungers, parasols, seats ---------------------------------------------------------------

def bench(m, is_weathered=False):
    """1.8 m garden bench: two stone feet, three seat planks, two back planks on oak posts. Faces -Y.
    Weathered: the pergola's grey-brown timber, to match its beams."""
    wood = (lambda part: mark_tops(weathered(part, m))) if is_weathered else (lambda part: part)
    parts = []
    for x in (-0.68, 0.68):
        parts.append(block("foot", (0.2, 0.46, 0.38), (x, 0, 0.19), m["stone"], 0.04))
        parts.append(wood(block("post", (0.1, 0.08, 0.5), (x, 0.2, 0.62), m["oak"], 0.02)))
    for y in (-0.16, 0, 0.16):
        parts.append(wood(plank("seat", 1.8, 0.14, 0.07, (0, y, 0.415), m["oak"])))
    for z in (0.62, 0.8):
        parts.append(wood(plank("back", 1.8, 0.06, 0.13, (0, 0.24, z), m["oak"])))
    return parts


def lounger(m):
    """A slatted sunbed along y with a white pad, its raised back at +Y (the map's north)."""
    parts = []
    for x in SIDES:
        parts.append(block("rail", (0.07, 1.6, 0.1), (x * 0.31, -0.05, 0.22), m["oak"], 0.02))
        for y in (-0.72, 0.5):
            parts.append(block("leg", (0.07, 0.07, 0.18), (x * 0.31, y, 0.09), m["oak"], 0.015))
    parts.append(block("deck", (0.62, 1.12, 0.06), (0, -0.28, 0.28), m["oak"], 0.02))
    parts.append(block("pad", (0.58, 1.08, 0.08), (0, -0.28, 0.35), m["white"], 0.035))
    back = block("back", (0.62, 0.62, 0.12), (0, 0.5, 0.48), m["oak"], 0.03)
    back.rotation_euler.x = math.radians(40)
    parts.append(back)
    pad = block("back_pad", (0.56, 0.56, 0.07), (0, 0.46, 0.56), m["white"], 0.03)
    pad.rotation_euler.x = math.radians(40)
    parts.append(pad)
    return parts


def lounger_with_towel(m):
    """The second pool sunbed, with a folded blue towel across the foot."""
    return lounger(m) + [block("towel", (0.48, 0.3, 0.035), (0, -0.56, 0.405), m["blue"], 0.008)]


def parasol(m):
    """A market parasol: stone base, steel pole, eight canvas panels alternating lit and shaded tone, a cream
    valance as the lit rim, a darker underside."""
    canopy = turned("canopy", m["orange"], [(2.44, 1.1), (2.5, 1.0), (2.7, 0.55), (2.84, 0.08), (2.86, 0.0)], 8)
    canopy.data.materials.append(m["orange_shade"])
    for k, poly in enumerate(canopy.data.polygons):
        poly.material_index = (k - 1) % 8 % 2 if 0 < k < len(canopy.data.polygons) - 1 else 0
    underside = turned("underside", m["orange_under"], [(2.4, 1.04), (2.62, 0.3), (2.66, 0.0)], 8)
    underside.data.flip_normals()
    return [
        turned("base", m["stone"], [(0, 0.3), (0.02, 0.32), (0.1, 0.3), (0.12, 0.08), (0.16, 0.05)], 8),
        bt.cylinder("pole", 0.035, 2.5, (0, 0, 1.33), m["steel"], 6),
        turned("valance", m["cream"], [(2.3, 1.06), (2.3, 1.12), (2.46, 1.13), (2.46, 1.07)], 8),
        canopy, underside,
        turned("finial", m["steel"], [(2.84, 0.06), (2.92, 0.06), (2.96, 0.0)], 6),
    ]


def pool_umbrella(m):
    """A low ivory canopy on a timber pole, with a slate-blue hem."""
    return [
        turned("base", m["stone"], [(0, 0.29), (0.11, 0.24), (0.14, 0.18)]),
        bt.cylinder("pole", 0.038, 2.24, (0, 0, 1.14), m["oak"], 6),
        turned("hem", m["blue"], [(2.05, 1.12), (2.12, 1.18), (2.18, 1.18)]),
        turned("canopy", m["cream"], [(2.18, 1.18), (2.37, 0.66), (2.49, 0.08), (2.51, 0)]),
    ]


def outdoor_sofa(m, width=1.84, cushion_offsets=(-0.39, 0.39)):
    """Weathered timber lounge seating with burgundy cushions, facing -Y."""
    wood = lambda part: mark_tops(weathered(part, m))  # noqa: E731
    half_width = width / 2
    parts = [wood(block("frame", (width, 0.84, 0.2), (0, 0, 0.16), m["oak"], 0.035))]
    for x in SIDES:
        for y in SIDES:
            parts.append(wood(block("foot", (0.1, 0.1, 0.08), (x * (half_width - 0.10), y * 0.36, 0.04), m["oak"], 0.02)))
        parts.append(wood(block("arm", (0.14, 0.84, 0.44), (x * (half_width - 0.07), 0, 0.42), m["oak"], 0.035)))
    for x in cushion_offsets:
        parts.append(block("seat", (0.76, 0.7, 0.16), (x, -0.04, 0.34), m["burgundy"], 0.06))
        back = block("back", (0.74, 0.18, 0.44), (x, 0.3, 0.6), m["burgundy"], 0.07)
        back.rotation_euler.x = math.radians(-10)
        parts.append(back)
    return parts


def outdoor_sofa_with_cushion(m):
    """The same sofa with a loose linen cushion leaning into one corner."""
    cushion = block("loose cushion", (0.43, 0.19, 0.37), (-0.53, 0.19, 0.57), m["cream"], 0.075)
    cushion.rotation_euler = (math.radians(-18), math.radians(-13), math.radians(9))
    return [*outdoor_sofa(m), cushion]


def outdoor_rug(m):
    """A muted terracotta outdoor weave with warm bands at both ends."""
    width, length, thickness = 5.4, 6.0, 0.028
    half_length = length / 2
    binding = thickness - 0.002
    backing = bt.box("binding", (width, length, binding), (0, 0, binding / 2), m["rug_binding"])
    bands = [(0.23, 0.16, m["rug_band"]), (0.48, 0.11, m["cream"])]
    parts = [backing]
    # Sink the striped inlays into the binding, leaving 2 mm between the two top surfaces.
    for side in SIDES:
        for inset, depth, material in bands:
            parts.append(bt.box("woven band", (width - 0.24, depth, 0.012),
                                (0, side * (half_length - inset), thickness - 0.006), material))
    return parts


def garden_table(m):
    """A square oak table on a stone pedestal, a small candle pot on top."""
    return [
        turned("foot", m["stone"], [(0, 0.34), (0.03, 0.36), (0.1, 0.32), (0.14, 0.12), (0.62, 0.1), (0.66, 0.16)], 8),
        mark_tops(weathered(block("top", (1.4, 1.4, 0.07), (0, 0, 0.7), m["oak"], 0.03), m)),
        weathered(block("apron", (1.2, 1.2, 0.08), (0, 0, 0.63), m["oak"], 0.02), m),
        turned("candle", m["white"], [(0.735, 0.07), (0.86, 0.06), (0.86, 0.0)], 6),
    ]


def picnic_table(m):
    """Classic picnic table: plank top, two bench planks, A-legs, 1.8 m long. Long side along x."""
    parts = []
    for y in (-0.27, -0.09, 0.09, 0.27):
        parts.append(plank("top", 1.8, 0.17, 0.06, (0, y, 0.74), m["oak"]))
    for y in SIDES:
        parts.append(plank("seat", 1.8, 0.28, 0.06, (0, y * 0.8, 0.44), m["oak"]))
    for x in (-0.65, 0.65):
        for y in SIDES:
            leg = block("leg", (0.09, 0.09, 0.95), (x, y * 0.42, 0.4), m["oak"], 0.02)
            leg.rotation_euler.x = y * math.radians(-38)
            parts.append(leg)
        parts.append(block("bearer", (0.09, 1.8, 0.08), (x, 0, 0.37), m["oak"], 0.02))
    return parts


# Piazza ---------------------------------------------------------------------------------------------

def kiosk(m):
    """A small timber kiosk: serving hatch on the front, striped awning, overhanging red roof. Faces -Y."""
    parts = [
        block("plinth", (2.7, 1.9, 0.14), (0, 0, 0.07), m["stone"], 0.03),
        block("body", (2.6, 1.8, 2.06), (0, 0, 0.14 + 1.03), m["beech"], 0.05),
        block("hatch", (1.8, 0.06, 0.9), (0, -0.9, 1.35), m["metal_dark"], 0.02),
        block("counter", (2.0, 0.34, 0.07), (0, -1.0, 0.92), m["oak"], 0.025),
        block("corner", (0.16, 0.16, 2.06), (-1.26, -0.86, 1.17), m["oak"], 0.03),
        block("corner", (0.16, 0.16, 2.06), (1.26, -0.86, 1.17), m["oak"], 0.03),
        block("roof", (3.0, 2.4, 0.16), (0, -0.1, 2.3), m["red"], 0.05),
        block("roof_cap", (2.4, 1.8, 0.12), (0, -0.1, 2.42), m["red"], 0.04),
    ]
    stripes = 7
    for i in range(stripes):
        x = -1.2 + 2.4 * (i + 0.5) / stripes
        stripe = block("awning", (2.4 / stripes + 0.005, 0.6, 0.05), (x, -1.12, 1.98), m["red"] if i % 2 == 0 else m["cream"], 0.015)
        stripe.rotation_euler.x = math.radians(22)
        parts.append(stripe)
    return parts


def signpost(m, board="pouf_blue"):
    """An oak post with a framed board facing -Y, its top at 1.45 m."""
    return [
        block("post", (0.1, 0.1, 1.5), (0, 0.06, 0.75), m["oak"], 0.02),
        block("frame", (0.86, 0.06, 0.52), (0, 0, 1.22), m["oak"], 0.02),
        block("board", (0.76, 0.07, 0.42), (0, -0.01, 1.22), m[board], 0.015),
        block("cap", (0.94, 0.12, 0.05), (0, 0.02, 1.5), m["oak"], 0.015),
    ]


def direction_sign(m):
    """A taller post with three arrow boards pointing different ways."""
    parts = [block("post", (0.1, 0.1, 2.0), (0, 0, 1.0), m["oak"], 0.02),
             turned("cap", m["oak"], [(2.0, 0.08), (2.06, 0.08), (2.12, 0.0)], 4)]
    for z, mat, side, turn in [(1.82, "pouf_blue", 1, 0), (1.56, "red", -1, 0.2), (1.3, "yellow", 1, -0.3)]:
        arrow = block("arrow", (0.8, 0.05, 0.2), (side * 0.38, 0, z), m[mat], 0.015)
        tip = block("tip", (0.16, 0.05, 0.16), (side * 0.8, 0, z), m[mat], 0.015)
        tip.rotation_euler.y = math.pi / 4
        for part in (arrow, tip):
            part.location.x, part.location.y = (part.location.x * math.cos(turn), part.location.x * math.sin(turn))
            part.rotation_euler.z = turn
        parts += [arrow, tip]
    return parts


def banner(m):
    """A tall pole with a red banner on an arm, gently waved."""
    parts = [turned("foot", m["stone"], [(0, 0.2), (0.12, 0.18), (0.2, 0.06)], 8),
             bt.cylinder("pole", 0.04, 4.5, (0, 0, 2.25), m["steel"], 6),
             turned("ball", m["yellow"], [(4.48, 0.04), (4.55, 0.07), (4.62, 0.04), (4.64, 0.0)], 6),
             block("arm", (1.2, 0.05, 0.05), (0.58, 0, 4.35), m["steel"], 0.01)]
    for i in range(3):
        panel = block("flag", (0.36, 0.04, 0.7), (0.2 + 0.36 * (i + 0.5), 0.05 * math.sin(i * 2.1), 3.98), m["red"], 0.012)
        panel.rotation_euler.z = 0.25 * math.sin(i * 2.1 + 1)
        parts.append(panel)
    return parts


def vending(m):
    """A blue vending machine: dark window with two shelves of colour, a white slot. Faces -Y."""
    return [
        block("body", (0.9, 0.8, 1.9), (0, 0, 0.95), m["blue"], 0.05),
        block("window", (0.56, 0.04, 1.1), (-0.1, -0.41, 1.15), m["metal_dark"], 0.015),
        block("goods", (0.48, 0.05, 0.12), (-0.1, -0.42, 1.4), m["orange"], 0.01),
        block("goods", (0.48, 0.05, 0.12), (-0.1, -0.42, 1.05), m["yellow"], 0.01),
        block("slot", (0.16, 0.05, 0.5), (0.3, -0.41, 1.2), m["white"], 0.015),
        block("tray", (0.5, 0.06, 0.16), (-0.1, -0.41, 0.35), m["metal_dark"], 0.015),
    ]


# Lawn objects ---------------------------------------------------------------------------------------

def planter(m):
    """A timber trough of flowering shrubs, 1.2 m long."""
    parts = [block("trough", (1.2, 0.5, 0.4), (0, 0, 0.2), m["brown"], 0.04),
             block("rim", (1.28, 0.58, 0.06), (0, 0, 0.41), m["oak"], 0.02)]
    for i, x in enumerate((-0.4, 0, 0.4)):
        parts.append(clump((x, 0.02 * (i - 1), 0.56), 0.27, m["leaf_dark"], m["leaf"], 0.25, 0.8))
    for x, y, mat in [(-0.25, -0.12, "red"), (0.18, 0.1, "yellow"), (0.45, -0.1, "red")]:
        parts.append(clump((x, y, 0.75), 0.06, m[mat], m[mat]))
    return parts


def pool_planter_round(m):
    """A round terracotta pot with a clipped shrub."""
    return [
        turned("pot", m["orange"], [(0, 0.25), (0.05, 0.29), (0.46, 0.37), (0.52, 0.37)]),
        clump((0, 0, 0.62), 0.37, m["leaf_dark"], m["leaf"], squash=1.18),
        clump((0.08, -0.03, 0.88), 0.23, m["leaf"], m["leaf_light"]),
    ]


def pool_planter_trough(m):
    """A low stone trough with three tufts of foliage."""
    return [
        block("trough", (1.25, 0.52, 0.32), (0, 0, 0.16), m["stone"], 0.06),
        block("soil", (1.11, 0.4, 0.028), (0, 0, 0.32), m["brown"], 0.006),
        *(clump((x, 0, z), 0.22, m["leaf_dark"], m["leaf"], squash=1.4)
          for x, z in [(-0.4, 0.46), (0, 0.54), (0.4, 0.48)]),
    ]


def swing(m):
    """Two oak A-frames and a seat hung from steel collars on the beam."""
    beam_height, beam_width = 2.38, 0.16
    foot_offset, joint_offset = 0.67, 0.025
    seat_height = 0.7
    chain_bottom, chain_top = seat_height + 0.01, beam_height - 0.12
    parts = [block("beam", (2.5, beam_width, beam_width), (0, 0, beam_height), m["oak"])]
    for end in SIDES:
        for side in SIDES:
            foot_y, joint_y = side * foot_offset, side * joint_offset
            run = foot_y - joint_y
            leg = block("leg", (0.12, 0.12, math.hypot(run, beam_height)),
                        (end * 1.1, (foot_y + joint_y) / 2, beam_height / 2), m["oak"], 0.025)
            leg.rotation_euler.x = math.atan2(run, beam_height)
            parts.append(leg)
        chain_x = end * 0.28
        parts.append(block("hanger", (0.075, beam_width + 0.04, 0.13),
                           (chain_x, 0, beam_height - 0.08), m["steel"], 0.012))
        parts.append(bt.cylinder("chain", 0.018, chain_top - chain_bottom,
                                 (chain_x, 0, (chain_bottom + chain_top) / 2), m["steel"], 6))
    parts.append(block("seat", (0.7, 0.3, 0.06), (0, 0, seat_height), m["oak"], 0.02))
    return parts


def pingpong(m):
    """A table tennis table along y: blue top with a white line, a net, steel legs."""
    parts = [block("top", (1.5, 2.7, 0.06), (0, 0, 0.73), m["pouf_blue"], 0.02),
             block("line", (0.03, 2.66, 0.062), (0, 0, 0.731), m["white"], 0.0),
             block("net", (1.6, 0.03, 0.16), (0, 0, 0.84), m["white"], 0.008)]
    for y in SIDES:
        parts.append(block("legs", (1.3, 0.08, 0.7), (0, y * 0.95, 0.35), m["steel"], 0.02))
    return parts


def grill(m):
    """A barbecue cart: dark firebox with a rounded lid, a chimney, side shelf."""
    return [
        block("cart", (1.0, 0.7, 0.56), (0, 0, 0.36), m["metal_dark"], 0.04),
        block("wheel_bar", (1.0, 0.08, 0.08), (0, 0, 0.06), m["metal_dark"], 0.02),
        turned("lid", m["metal_dark"], [(0.64, 0.42), (0.74, 0.4), (0.84, 0.3), (0.9, 0.0)], 8),
        block("shelf", (0.4, 0.5, 0.04), (0.68, 0, 0.62), m["oak"], 0.015),
        bt.cylinder("chimney", 0.08, 1.0, (0.36, 0.18, 1.2), m["metal_dark"], 8),
        turned("chimney_cap", m["metal_dark"], [(1.7, 0.14), (1.74, 0.14), (1.82, 0.0)], 8),
    ]


def birdbath(m):
    """A turned stone birdbath: pedestal and a shallow bowl of water."""
    return [
        turned("pedestal", m["stone"], [(0, 0.24), (0.06, 0.24), (0.12, 0.14), (0.7, 0.11), (0.8, 0.16)], 8),
        turned("bowl", m["stone"], [(0.8, 0.16), (0.86, 0.38), (0.96, 0.42), (0.98, 0.36), (0.92, 0.33)], 8),
        turned("water", m["water"], [(0.92, 0.34), (0.93, 0.0)], 8),
    ]


def garden_stool(m):
    """A painted tub stool with an oak lid."""
    return [turned("tub", m["yellow"], [(0, 0.24), (0.03, 0.27), (0.46, 0.3), (0.5, 0.28)], 8),
            block("lid", (0.62, 0.62, 0.08), (0, 0, 0.54), m["oak"], 0.03)]


def birdhouse(m):
    """A birdhouse on a post: a little box with a pitched brown roof and a perch."""
    parts = [block("post", (0.1, 0.1, 1.9), (0, 0, 0.95), m["oak"], 0.02),
             block("house", (0.32, 0.3, 0.3), (0, 0, 2.05), m["yellow"], 0.03),
             bt.cylinder("hole", 0.05, 0.02, (0, -0.155, 2.08), m["metal_dark"], 6),
             block("perch", (0.04, 0.12, 0.04), (0, -0.2, 1.98), m["oak"], 0.0)]
    parts[-2].rotation_euler.x = math.pi / 2
    for x in SIDES:
        roof = block("roof", (0.26, 0.42, 0.04), (x * 0.1, 0, 2.27), m["brown"], 0.015)
        roof.rotation_euler.y = -x * math.radians(38)
        parts.append(roof)
    return parts


def hammock(m):
    """A fabric hammock 4.4 m long along y, sagging between two tree trunks, ropes to 1.5 m."""
    parts = []
    count = 8
    for i in range(count):
        t = (i + 0.5) / count
        y = -1.6 + 3.2 * t
        z = 0.75 + 1.2 * (2 * t - 1) ** 2 * 0.5
        seg = block("cloth", (0.7 - 0.25 * abs(2 * t - 1), 3.2 / count + 0.02, 0.06), (0, y, z), m["burgundy"], 0.02)
        seg.rotation_euler.x = -math.atan(2.4 * (2 * t - 1) / 3.2 * 1.0)
        parts.append(seg)
    for y in SIDES:
        rope = bt.cylinder("rope", 0.015, 0.75, (0, y * 1.95, 1.25), m["steel"], 4)
        rope.rotation_euler.x = y * math.radians(-62)
        parts.append(rope)
        parts.append(bt.cylinder("ring", 0.12, 0.1, (0, y * 2.2, 1.45), m["oak"], 8))
    return parts


def jetty(m):
    """A timber jetty 5.8 m long along y: planks with gaps over two bearers, four posts."""
    parts = []
    length = 5.8
    count = 22
    for i in range(count):
        y = -length / 2 + length * (i + 0.5) / count
        parts.append(plank("plank", 1.4, length / count - 0.04, 0.06, (0, y, 0.2), m["oak"]))
    for x in SIDES:
        parts.append(block("bearer", (0.1, length, 0.1), (x * 0.5, 0, 0.12), m["oak"], 0.02))
        for y in SIDES:
            parts.append(block("post", (0.12, 0.12, 0.8), (x * 0.65, y * 2.8, 0.4), m["oak"], 0.025))
    return parts


def lily_pad(m):
    pad = turned("pad", m["leaf"], [(0, 0.3), (0.03, 0.3), (0.03, 0.0)], 7)
    return [pad, clump((0.08, 0.05, 0.08), 0.08, m["white"], m["white"])]


def whiteboard_easel(m):
    """A garden whiteboard on two steel legs with a tray."""
    parts = [block("board", (2.0, 0.06, 1.2), (0, 0, 1.2), m["white"], 0.02),
             block("frame", (2.08, 0.05, 1.28), (0, 0.02, 1.2), m["steel"], 0.02),
             block("tray", (1.6, 0.12, 0.04), (0, -0.07, 0.62), m["steel"], 0.01)]
    for x in SIDES:
        parts.append(block("leg", (0.06, 0.06, 1.85), (x * 1.0, 0.02, 0.925), m["steel"], 0.015))
        parts.append(block("foot", (0.08, 0.5, 0.05), (x * 1.0, 0.02, 0.025), m["steel"], 0.015))
    return parts


def garden_clock(m):
    """A station clock on a post: round white face in a dark rim, two hands."""
    face = turned("face", m["white"], [(-0.08, 0.0), (-0.08, 0.4), (0.08, 0.4), (0.08, 0.0)], 12)
    rim = turned("rim", m["metal_dark"], [(-0.09, 0.41), (-0.09, 0.46), (0.09, 0.46), (0.09, 0.41)], 12)
    for part in (face, rim):
        part.rotation_euler.x = math.pi / 2
        part.location.z = 2.15
    hands = [block("hour", (0.05, 0.02, 0.22), (0.05, -0.09, 2.22), m["metal_dark"], 0.0),
             block("minute", (0.32, 0.02, 0.04), (0.14, -0.09, 2.15), m["metal_dark"], 0.0)]
    hands[0].rotation_euler.y = 0.4
    return [turned("foot", m["stone"], [(0, 0.22), (0.1, 0.2), (0.16, 0.08)], 8),
            bt.cylinder("pole", 0.07, 1.7, (0, 0, 0.9), m["metal_dark"], 8), face, rim, *hands]


def lifebuoy_stand(m):
    """Two steel posts with a red ring buoy hung between them."""
    ring = turned("ring", m["red"], [(-0.06, 0.18), (-0.06, 0.3), (0.06, 0.3), (0.06, 0.18), (-0.06, 0.18)], 12)
    ring.rotation_euler.x = math.pi / 2
    ring.location.z = 0.95
    parts = [ring]
    for y in SIDES:
        parts.append(block("post", (0.06, 0.06, 1.3), (0, y * 0.38, 0.65), m["steel"], 0.015))
    parts.append(block("bar", (0.06, 0.82, 0.06), (0, 0, 1.28), m["steel"], 0.015))
    parts[0].rotation_euler.z = math.pi / 2
    return parts


def pool_float(m):
    return [turned("float", m["yellow"], [(0, 0.3), (0.08, 0.38), (0.16, 0.3), (0.16, 0.16), (0.08, 0.1), (0, 0.16)], 10)]


def ashtray(m):
    return [turned("stand", m["metal_dark"], [(0, 0.16), (0.04, 0.16), (0.06, 0.06), (0.86, 0.06), (0.9, 0.2), (1.0, 0.2), (1.0, 0.0)], 8)]


# Edges and rails ------------------------------------------------------------------------------------

def coping(m):
    """One stone coping slab, 1.2 m along x: laid end to end round the pool with a hairline between."""
    return [block("slab", (1.18, 0.3, 0.14), (0, 0, 0.07), m["stone"], 0.035)]


def log_rail(m):
    """A sandbox edge timber, 1 m along x."""
    return [block("timber", (0.98, 0.14, 0.2), (0, 0, 0.1), m["oak"], 0.04)]


def railing(m):
    """A dark steel railing bay, 1.3 m along x: a post at each end, a top and a middle rail."""
    parts = [block("top", (1.3, 0.07, 0.06), (0, 0, 1.0), m["metal_dark"], 0.015),
             block("middle", (1.3, 0.04, 0.04), (0, 0, 0.5), m["metal_dark"], 0.01)]
    for x in SIDES:
        parts.append(turned("post", m["metal_dark"], [(0, 0.07), (0.03, 0.07), (0.05, 0.035), (1.0, 0.035), (1.04, 0.05), (1.06, 0.0)], 6))
        parts[-1].location.x = x * 0.62
    return parts


def parapet_post(m):
    """A steel parapet post with a foot plate and a round cap, 1 m tall."""
    return [turned("post", m["steel"], [(0, 0.08), (0.025, 0.08), (0.04, 0.04), (0.96, 0.04), (0.98, 0.055), (1.03, 0.0)], 6)]


def materials():
    mat = bt.material
    return {
        "oak": mat("oak", "#b07a4a"), "beech": mat("wood", "#d9bf94"), "stone": mat("stone", "#c2b49a"),
        "steel": mat("steel", "#cbd5e1", 0.5), "metal_dark": mat("metal_dark", "#334155", 0.5),
        "metal_grey": mat("metal_grey", "#64748b", 0.5), "white": mat("white_furn", "#f1f5f9"),
        "burgundy": mat("cushion_muted", "#9a4e58"),
        # Muted paints with their own colour (a time-of-day class each in organic.js), after t3ssel8r's calm palette.
        "orange": mat("terracotta", "#c47e60"), "orange_shade": mat("terracotta_shade", "#a6654e"),
        "orange_under": mat("terracotta_under", "#7a4c40"), "cream": mat("canvas_cream", "#eadcc0"),
        "rug_binding": mat("terracotta_rug", "#986f66"), "rug_band": mat("terracotta_rug_band", "#b4877a"),
        "red": mat("brick_red", "#b35a4b"), "yellow": mat("ochre", "#cfa553"), "blue": mat("slate_blue", "#5d7894"),
        "brown": mat("brown", "#8b5a2b"),
        "timber": mat("timber", "#8a7a68"), "timber_top": mat("timber_top", "#b39573"), "pouf_blue": mat("slate_blue", "#5d7894"), "water": mat("water", "#8ec8c6"),
        "leaf": mat("leaf", "#4d7d55"), "leaf_dark": mat("leaf_dark", "#35594a"),
        "leaf_light": mat("leaf_light", "#86b05e"),
        "board_light": mat("board_light", "#8d9095"), "board_dark": mat("board_dark", "#5b6470"),
        "chess_cream": mat("chess_cream", "#f8d8a0"),
        "chess_ebony": mat("chess_ebony", "#2b231f"),
    }


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    m = materials()
    models = {
        "pergola": pergola(m), "ac_unit": ac_unit(m), "ac_screen": ac_screen(m), "ac_plinth": ac_plinth(m), "hedge": hedge(m),
        "bench": bench(m), "bench_weathered": bench(m, is_weathered=True), "lounger": lounger(m), "parasol": parasol(m), "outdoor_sofa": outdoor_sofa(m),
        "outdoor_sofa_with_cushion": outdoor_sofa_with_cushion(m),
        "outdoor_armchair": outdoor_sofa(m, width=1.08, cushion_offsets=(0,)), "outdoor_rug": outdoor_rug(m),
        "garden_table": garden_table(m), "picnic_table": picnic_table(m), "kiosk": kiosk(m), "signpost": signpost(m),
        "direction_sign": direction_sign(m), "banner": banner(m), "vending": vending(m), "planter": planter(m),
        "swing": swing(m), "pingpong": pingpong(m), "grill": grill(m), "birdbath": birdbath(m), "garden_stool": garden_stool(m),
        "birdhouse": birdhouse(m), "hammock": hammock(m), "jetty": jetty(m), "lily_pad": lily_pad(m),
        "whiteboard_easel": whiteboard_easel(m), "garden_clock": garden_clock(m),
        "lounger_with_towel": lounger_with_towel(m), "pool_umbrella": pool_umbrella(m),
        "pool_planter_round": pool_planter_round(m), "pool_planter_trough": pool_planter_trough(m),
        "lifebuoy_stand": lifebuoy_stand(m), "pool_float": pool_float(m), "ashtray": ashtray(m),
        "coping": coping(m), "log_rail": log_rail(m), "railing": railing(m), "parapet_post": parapet_post(m),
    }
    for name, parts in models.items():
        obj = bt.join(parts, name)
        bt.drop_to_floor(obj)
        if name == "outdoor_armchair":
            bt.open_underside(obj)
        bt.export_glb([obj], args.out, name)
        bpy.data.objects.remove(obj)
