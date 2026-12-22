"""Office storage and equipment, in metres with the front towards Blender -Y.

blender -b --factory-startup --python tools/blender/storage.py -- --out <dir>
"""
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

COLORS = {
    "board": "#f8fafc", "locker": "#9ca3af", "cabinet": "#f1f5f9",
    "steel": "#aeb8c4", "metal_grey": "#64748b", "metal_dark": "#1e293b",
    "chair_black": "#18181b", "tv": "#1d4ed8", "screen": "#0b3b4a",
    "spines": "#ffffff", "beech": "#e6dcc0", "oak": "#dda05e", "camel": "#b45309",
    "red": "#dc2626", "yellow": "#eab308", "blue": "#2563eb", "grey": "#64748b",
    "brown": "#78350f", "orange": "#ea580c", "aluminium": "#94a3b8", "navy": "#2b3e82",
    "bike_frame": "#b8b8b8", "bike_spoke": "#838d96",
    "binder": "#1e40af", "wood": "#c49a6c", "status": "#4ecdc4",
    "picture_sky": "#a5c5d5", "picture_ridge": "#648a73", "picture_meadow": "#9cbf67",
}


def printed(part, edge_uv, face=None):
    """Use one texel of the shared print for the trim and stretch the print over the front only."""
    bt.apply_modifiers(part)
    mesh = part.data
    uv = mesh.uv_layers.new().data
    for polygon in mesh.polygons:
        for i in polygon.loop_indices:
            u, v = edge_uv
            if face and polygon.normal.y < -0.999:
                x, _, z = mesh.vertices[mesh.loops[i].vertex_index].co
                u, v = 0.5 + x / face[0], 0.5 - z / face[1]
            # The glTF exporter inverts V. The viewer replaces the material with a CanvasTexture.
            uv[i].uv = (u, v)
    return part


def panel(name, size, center, mat, radius=.08, segments=2):
    """Round the broad face independently of the thickness of a door, lid or shelf."""
    blank = tuple(max(d, radius * 2.1) for d in size)
    obj = bt.box(name, blank, center, mat, radius, segments)
    obj.scale = tuple(d / b for d, b in zip(size, blank))
    return obj


def feet(mat, x, y):
    """Four short splayed feet under a recessed base."""
    parts = []
    radius, length, tilt = .047, .121, .2
    z = length / 2 * math.cos(tilt) + radius * math.sin(tilt)
    for side in (-1, 1):
        for end in (-1, 1):
            foot = bt.cylinder("foot", radius, length, (side * x, end * y, z), mat, 8)
            foot.rotation_euler.y = -tilt * side
            parts.append(foot)
    return parts


def whiteboard(m, width=1.3, height=.9, depth=.045, frame="aluminium"):
    face = (width - .16, .012, height - .16)
    return [
        panel("rim", (width, depth * .58, height), (0, 0, height / 2), m[frame], .112, 3),
        printed(panel("writing", face, (0, -depth * .32, height / 2), m["board"], .065),
                (.5, .15), (face[0] - .12, face[2] - .12)),
        panel("tray", (.54, depth * .5, .053), (0, -depth * .46, .06), m["metal_dark"], .043),
    ]


def lockers(m):
    # The existing print has two doors per column, including their blue number plates.
    grey = (.33, .3)
    parts = [printed(bt.box("case", (1.32, .432, 1.88), (0, 0, .94), m["locker"], .038), grey)]
    for x in (-.43, 0, .43):
        door = bt.box("doors", (.414, .048, 1.82), (x, -.235, .94), m["locker"], .018)
        parts.append(printed(door, grey, (.38, 1.79)))
        for z in (.48, 1.39):
            handle = bt.box("latch", (.055, .028, .14), (x - .119, -.263, z), m["locker"], .012)
            parts.append(printed(handle, (.16, .26)))
    return parts


def cupboards(m):
    white, metal = m["cabinet"], m["metal_grey"]
    parts = [panel("back", (2.27, .034, 1.8), (0, .033, .96), metal),
             panel("cornice", (2.4, .078, .14), (0, .011, 1.88), white),
             panel("plinth", (2.15, .074, .12), (0, .013, .06), metal)]
    for i in range(4):
        x = (i - 1.5) * .568
        parts.append(panel("door", (.552, .039, 1.72), (x, .003, .96), white, .09))
        pull = x + (.19 if i % 2 == 0 else -.19)
        parts.append(panel("pull", (.066, .04, .34), (pull, -.03, .94), metal, .04))
    return parts


def office_tv(m):
    # The live map picture sits 4 mm beyond this exact 1.20 x 0.68 m panel.
    return [
        panel("bezel", (1.3, .07, .78), (0, 0, .39), m["metal_dark"], .114, 3),
        printed(bt.box("picture", (1.2, .02, .68), (0, -.04, .39), m["tv"]), (0, 0), (1.2, .68)),
    ]


def mobile_tv(m):
    frame = m["chair_black"]
    # Fitting adds the cart's 2 cm ground clearance back to the screen centre.
    height = 1.45 - .02
    parts = [
        panel("bezel", (1.65, .08, .96), (0, 0, height), frame, .126, 3),
        printed(bt.box("display", (1.54, .02, .86), (0, -.045, height), m["tv"]), (0, 0), (1.54, .86)),
        bt.box("brace", (.84, .07, .074), (0, 0, .105), frame, .03),
    ]
    for x in (-.37, .37):
        parts.append(panel("rail", (.125, .55, .086), (x, 0, .105), frame, .06))
        parts.append(bt.cylinder("post", .044, .9, (x, 0, .57), frame))
        for y in (-.211, .211):
            wheel = bt.cylinder("caster", .046, .057, (x, y, .046), frame, 8)
            wheel.rotation_euler.y = math.pi / 2
            parts.append(wheel)
    return parts


def kitchenette(m):
    body, wood, steel, dark = m["cabinet"], m["beech"], m["steel"], m["metal_dark"]
    # The front faces -Y, like every model. The upper cabinet sits against the wall at +Y,
    # with a niche for the two 58 cm microwaves.
    wall, depth = .325, .38
    centre = wall - depth / 2
    parts = [
        panel("base", (2.05, .38, .8), (0, .011, .4), body, .09, 1),
        panel("counter", (2.24, .65, .12), (0, 0, .86), steel, .125),
        panel("top", (2.2, depth, .26), (0, centre, 1.85), wood, .08, 1),
        panel("shelf", (1.22, depth, .08), (0, centre, 1.34), wood, .04, 1),
        panel("niche back", (1.22, .04, .34), (0, wall - .02, 1.55), wood, .02, 1),
    ]
    for side in (-1, 1):
        parts.extend([
            panel("end", (.49, depth, .68), (side * .855, centre, 1.64), wood, .08, 1),
            panel("bowl", (.5, .37, .055), (.596 * side, 0, .911), dark, .115),
            bt.cylinder("tap", .037, .247, (.596 * side, .205, 1.03), dark, 8),
            panel("spout", (.083, .236, .084), (.596 * side, .136, 1.144), dark, .04, 1),
        ])
        for offset in (.252, .756):
            x = side * offset
            parts.append(panel("door", (.48, .092, .634), (x, -.197, .471), body, .07, 1))
            parts.append(panel("pull", (.21, .09, .064), (x, -.267, .691), m["metal_grey"], .04, 1))
    # The wall texture starts with a dark skirting strip. Sample the plain beech
    # above it, including on the overhangs visible from the back.
    return [printed(part, (.5, .5)) if part.active_material == wood else part for part in parts]


def fridge(m):
    white, metal, steel = m["cabinet"], m["metal_grey"], m["steel"]
    return [
        panel("plinth", (.39, .34, .116), (0, .04, .058), metal),
        panel("cold box", (.54, .359, .762), (0, .0805, .459), white, .122, 3),
        panel("seal", (.488, .074, .644), (0, -.086, .45), metal, .074),
        panel("door", (.526, .131, .697), (0, -.159, .4485), white, .115, 3),
        panel("chrome lever", (.084, .096, .34), (-.164, -.212, .534), metal, .042),
        panel("badge", (.108, .042, .058), (.09, -.217, .645), steel, .03),
    ]


def microwave(m):
    steel, glass, panel_colour = m["steel"], m["metal_dark"], m["metal_grey"]
    # 0.58 x 0.415 x 0.36 m with the window and controls proud of the 0.394 m deep body.
    front = -.197
    parts = [
        panel("oven", (.58, .394, .36), (0, 0, .18), steel, .088, 3),
        panel("window", (.37, .03, .23), (-.075, front - .006, .18), glass, .05),
        panel("controls", (.12, .03, .23), (.205, front, .18), panel_colour, .03),
    ]
    for z in (.125, .235):
        knob = bt.cylinder("dial", .02, .03, (.205, front - .006, z), glass, 10, .006, 1)
        knob.rotation_euler.x = math.pi / 2
        parts.append(knob)
    return parts


def server_rack(m):
    dark, black = m["metal_dark"], m["chair_black"]
    parts = [
        panel("base", (.49, .665, .176), (0, 0, .088), black),
        panel("tower", (.54, .594, 1.59), (0, 0, .917), dark, .092),
        panel("hood", (.6, .83, .192), (0, 0, 1.704), black, .09),
    ]
    # The network ports at the rear stay visible when the rack faces the wall.
    for side in (-1, 1):
        for level in range(6):
            z = .288 + level * .235
            parts.append(panel("blade", (.477, .134, .168), (0, .332 * side, z), black, .06, 1))
            parts.append(bt.box("indicator", (.083, .035, .064), (.14, .397 * side, z), m["status"]))
            parts.append(bt.box("slot", (.213, .033, .035), (-.068, .396 * side, z), dark))
    return parts


def printer(m, copier=False):
    width, depth, height = (.76, .66, 1.22) if copier else (.6, .5, 1.015)
    base = m["chair_black" if copier else "metal_grey"]
    lid = m["metal_dark" if copier else "cabinet"]
    dark = m["metal_dark"]
    body_top = height - .475
    feeder = panel("feeder", (.342, .254, .082), (-.04, .026, height - .075), lid, .054)
    feeder.rotation_euler.y = -.32
    bt.apply_modifiers(feeder)
    feeder.location.z = height - max((feeder.matrix_world.to_3x3() @ v.co).z for v in feeder.data.vertices)
    parts = [
        panel("plinth", (width - .21, depth - .16, .132), (0, 0, .066), dark),
        panel("body", (width - .096, depth - .09, body_top - .07), (0, 0, body_top / 2 + .035), base, .094),
        panel("outfeed", (width - .054, depth, .08), (0, 0, body_top), dark),
        panel("paper", (.334, depth - .041, .028), (-.063, 0, body_top + .05), m["cabinet"], .032, 1),
        panel("bridge", (.138, depth - .105, .29), (width / 2 - .119, 0, body_top + .109), base, .064),
        panel("scanner", (width, depth, .16), (0, 0, height - .184), lid, .079, 3),
        panel("feed slot", (.43, .32, .052), (0, 0, height - .116), dark, .042),
        feeder,
    ]
    for i in range(2 if copier else 1):
        z = .252 + i * .227
        parts.append(panel("cassette", (width - .166, .07, .18), (0, -.5 * depth + .061, z), base))
        parts.append(panel("grip", (.21, .069, .056), (0, -.5 * depth + .039, z), dark, .034))
    return parts


def hand_dryer(m):
    return [
        panel("shell", (.26, .16, .257), (0, 0, .1915), m["steel"], .107, 3),
        panel("nozzle", (.154, .108, .113), (0, -.021, .0565), m["metal_grey"], .055),
    ]


def drawers(m, wide=False, black=False):
    width, height = (.5, .645) if wide else (.42, .63)
    body = m["chair_black" if black else "metal_grey"]
    metal = m["steel"]
    parts = [
        panel("plinth", (width - .16, .32, .105), (0, .032, .0525), body),
        panel("case", (width - .06, .365, height - .158), (0, .043, height / 2), body, .072),
        panel("top", (width, .5, .094), (0, 0, height - .075), body, .091),
        panel("papers", (.264, .204, .036), (.018, -.016, height - .018), m["cabinet"], .033, 1),
    ]
    for i in range(3):
        z = .17 + i * .14
        parts.append(panel("drawer", (width - .104, .095, .129), (0, -.153, z), body, .043))
        parts.append(panel("grip", (.161, .074, .052), (0, -.212, z), metal, .032))
    return parts


def books(m, x, z, width, row, count=8, height=.35):
    """Stand mixed spines on the shelf, reserving room for one tilted volume."""
    # Palette order in storage.js: red, yellow, blue, green, orange, paper, navy.
    order = (2, 1, 0, 6, 4, 3, 5, 2, 0, 3, 1, 4, 6, 1, 3, 4)
    weights = (1.1, .84, 1.24, .82, 1.02, .87, 1.17, .94)
    angle = .402 if row % 2 else -.39
    leaning = 2 if angle > 0 else count - 3
    unit = (width - height * abs(math.sin(angle)) - .006 * count) / sum(weights[:count])
    cursor = x - width / 2
    parts = []
    for i in range(count):
        w = unit * weights[i]
        h = height * (1, .81, .93, .73, .98, .88, .76)[(i + 2 * row) % 7]
        tilt = angle if i == leaning else 0
        if tilt:
            h = height - .019
        span = w * math.cos(tilt) + h * abs(math.sin(tilt))
        rise = h * math.cos(tilt) + w * abs(math.sin(tilt))
        book = bt.box("book", (w, .235 + .013 * (i % 3), h),
                      (cursor + span / 2, 0, z + rise / 2), m["spines"])
        book.rotation_euler.y = tilt
        colour = order[(i + 5 * row) % len(order)]
        parts.append(printed(book, ((colour + .5) / 7, .5)))
        cursor += span + .006
    return parts


def shelving(m, width=.9, depth=.35, finish="cabinet", bays=1, kitchen=False):
    frame = m[finish]
    height = 1.85 if kitchen else 1.9
    span = width - .172
    pitch = (height - .32) / 4
    parts = feet(frame, span / 2 - .03, depth / 2 - .081)
    parts.extend([
        panel("crown", (width, depth, .137), (0, 0, height - .0685), frame, .106),
        panel("base", (width - .032, depth, .127), (0, 0, .1485), frame, .083, 1),
    ])
    for side in (-1, 1):
        upright = panel("upright", (.077, depth - .062, height - .23),
                        (side * span / 2, 0, height / 2), frame, .073, 1)
        upright.rotation_euler.y = -.036 * side
        parts.append(upright)
    if bays == 2:
        parts.append(bt.cylinder("pot", .108, .196, (-.6, 0, 1.99), m["metal_grey"], 8))
        for x, z, radius in [(-.6, 2.201, .163), (-.62, 2.371, .099)]:
            leaf = bt.cylinder("leaves", radius, radius * 2, (x, 0, z), m["spines"], 7, .095, 1)
            parts.append(printed(leaf, (3.5 / 7, .5)))
        parts.append(panel("divider", (.067, depth - .062, height - .23), (0, 0, height / 2), frame, .06, 1))
    for row in range(4):
        z = .212 + pitch * row
        if row:
            parts.append(panel("shelf", (width - .056, depth, .072), (0, 0, z - .036), frame, .075, 1))
        if not kitchen:
            for bay in range(bays):
                x = (bay - (bays - 1) / 2) * span / bays
                parts.extend(books(m, x, z, span / bays - .105 - .024 * row, row + bay * 2, height=.31))
    if kitchen:
        z = .212 + 2 * pitch
        parts.append(bt.cylinder("jar", .103, .221, (0, 0, z + .11), m["binder"], 12, .036))
        parts.append(bt.cylinder("lid", .088, .048, (0, 0, z + .24), frame, 12, .018, 1))
    return parts


def sideboard(m, wide=False):
    width, depth = (1.2, .4) if wide else (1, .36)
    white, metal = m["cabinet"], m["metal_grey"]
    parts = feet(metal, width / 2 - .14, depth / 2 - .084)
    parts.extend([
        panel("body", (width - .104, depth - .118, .61), (0, .044, .398), white, .09),
        panel("cap", (width, depth, .126), (0, 0, .737), white, .094),
    ])
    for side in (-1, 1):
        parts.append(panel("door", (width / 2 - .079, .092, .503),
                           (side * (width / 4 - .027), .073 - depth / 2, .395), white, .073))
        parts.append(bt.cylinder("knob", .047, .067, (.09 * side, .044 - depth / 2, .51), metal, 10, .02, 1))
        parts[-1].rotation_euler.x = math.pi / 2
    parts.extend(books(m, -.118 if wide else 0, .8, width - (.389 if wide else .15), 0,
                       count=6, height=.28 if wide else .26))
    if wide:
        parts.append(bt.cylinder("pot", .102, .115, (.406, 0, .854), white, 10, .02, 1))
        parts.append(printed(bt.cylinder("leaves", .116, .165, (.406, 0, .968), m["spines"], 9, .076),
                             (3.5 / 7, .5)))
    return parts


def coat(mat, side):
    """Drape an elliptical hem, waist, shoulders and collar around the hanger."""
    x, y = side * .096, side * .055
    rings = [(.795, .113, .113), (.85, .119, .117), (1.16, .081, .085),
             (1.44, .103, .102), (1.514, .091, .093), (1.61, .043, .048)]
    vertices, faces = [], []
    n = 10
    for level, (z, rx, ry) in enumerate(rings):
        for i in range(n):
            angle = i * math.tau / n
            vertices.append((x + rx * math.cos(angle), y + ry * math.sin(angle),
                             z + (.036 if side < 0 else 0) + .015 * math.sin(angle * 3)))
            if level:
                a = level * n + i
                b = level * n + (i + 1) % n
                faces.append((a - n, b - n, b, a))
    faces.extend([list(reversed(range(n))), list(range(len(vertices) - n, len(vertices)))])
    mesh = bpy.data.meshes.new("coat")
    mesh.from_pydata(vertices, [], faces)
    parts = [bt.new_object("coat", mesh, mat)]
    for end in (-1, 1):
        sleeve = panel("sleeve", (.095, .094, .526), (side * .138, y + end * .047, 1.251), mat, .052)
        sleeve.rotation_euler = (end * .1, -side * .137, 0)
        parts.append(sleeve)
    return parts


def stand(m, white=False, occupied=False):
    pole = m["cabinet" if white else "chair_black"]
    parts = [
        bt.cylinder("base", .18, .082, (0, 0, .041), pole, 16, .032),
        bt.cylinder("socket", .08, .151, (0, 0, .121), pole, 10, .03, 1),
        bt.cylinder("stem", .035, 1.63, (0, 0, .925), pole, 10, .016, 1),
    ]
    for i in range(4):
        angle = math.pi * i / 2
        peg = bt.cylinder("hook", .03, .202, (.071 * math.cos(angle), .071 * math.sin(angle), 1.625),
                          pole, 8, .013, 1)
        peg.rotation_euler = (0, .89, angle)
        parts.append(peg)
    if occupied:
        parts.extend(coat(m["chair_black"], -1))
        parts.extend(coat(m["camel"], 1))
    return parts


def laptop(m):
    frame = m["aluminium"]
    lid = panel("lid", (.34, .018, .224), (0, .08, .121), frame, .035)
    display = panel("display", (.307, .011, .189), (0, .068, .122), m["screen"], .022)
    lid.rotation_euler.x = display.rotation_euler.x = -.264
    return [
        panel("base", (.34, .224, .019), (0, -.016, .0095), frame, .04),
        panel("keys", (.282, .124, .009), (0, .007, .021), m["chair_black"], .025, 1),
        lid, display,
    ]


def coffee(m):
    width, depth = .78, .73
    black, dark = m["chair_black"], m["metal_dark"]
    return [
        panel("plinth", (width - .21, depth - .21, .202), (0, 0, .101), dark),
        panel("case", (width - .09, depth - .123, 1.616), (0, .04, .94), black, .116, 3),
        panel("canopy", (width, depth, .213), (0, 0, 1.7535), dark, .105),
        panel("selector", (.326, .091, .4), (0, -.289, 1.27), m["red"], .09),
        panel("recess", (.384, .086, .33), (0, -.283, .813), dark),
        panel("drip tray", (.439, .206, .072), (0, -.262, .631), dark),
        bt.cylinder("cup", .086, .16, (0, -.278, .745), m["red"], 12, .027),
    ]


def extinguisher(m):
    return [
        bt.cylinder("tank", .078, .493, (0, 0, .2465), m["red"], 14, .065),
        bt.cylinder("band", .08, .123, (0, 0, .235), m["cabinet"], 14),
        bt.cylinder("valve", .039, .099, (0, 0, .52), m["chair_black"], 8),
        panel("lever", (.19, .053, .053), (.016, 0, .577), m["chair_black"], .032),
        panel("plate", (.24, .02, .24), (0, .07, 1), m["cabinet"], .061),
        panel("mark", (.175, .025, .175), (0, .061, 1), m["red"], .053),
    ]


def backpack(m):
    return [
        panel("bag", (.3, .178, .379), (0, .017, .1895), m["chair_black"], .128, 3),
        panel("pocket", (.242, .088, .185), (0, -.065, .141), m["navy"], .074),
        panel("strap", (.125, .05, .095), (0, .031, .3725), m["chair_black"], .042),
    ]


def bottle(m, finish="orange"):
    return [
        bt.cylinder("bottle", .04, .211, (0, 0, .1055), m[finish], 12, .034),
        bt.cylinder("lid", .028, .047, (0, 0, .2165), m["chair_black"], 12, .009, 1),
    ]


def cartons(m):
    parts = []
    for x, h in [(-.45, .405), (0, .308), (.45, .405)]:
        parts.extend([
            panel("carton", (.398, .363, h - .044), (x, 0, (h - .044) / 2), m["oak"], .072, 1),
            panel("lid", (.42, .388, .066), (x, 0, h - .033), m["wood"], .06, 1),
        ])
        if x >= 0:
            parts.append(panel("parcel", (.366, .324, .295), (x, 0, h + .1475), m["oak"], .07, 1))
            parts.append(bt.box("tape", (.083, .305, .016), (x, 0, h + .292), m["beech"]))
    return parts


def bike_tube(name, start, end, radius, material):
    start, end = Vector(start), Vector(end)
    direction = end - start
    tube = bt.cylinder(name, radius, direction.length, (start + end) / 2, material, 6)
    tube.rotation_euler = direction.to_track_quat('Z', 'Y').to_euler()
    return tube


def bicycle(m):
    """An open-rim city bike, pitched towards the stand around its wheelbase."""
    axle = .335
    rear, front = (-.56, 0, axle), (.56, 0, axle)
    parts = []
    for x, _, z in (rear, front):
        bpy.ops.mesh.primitive_torus_add(major_segments=16, minor_segments=4, major_radius=.307,
                                        minor_radius=.028, location=(x, 0, z), rotation=(math.pi / 2, 0, 0))
        tyre = bpy.context.object
        tyre.data.materials.append(m["chair_black"])
        parts.append(tyre)
        bpy.ops.mesh.primitive_torus_add(major_segments=16, minor_segments=4, major_radius=.273,
                                        minor_radius=.018, location=(x, 0, z), rotation=(math.pi / 2, 0, 0))
        rim = bpy.context.object
        rim.data.materials.append(m["metal_grey"])
        parts.append(rim)
        for angle in (0, math.pi / 3, 2 * math.pi / 3):
            dx, dz = .273 * math.cos(angle), .273 * math.sin(angle)
            parts.append(bike_tube("spoke", (x - dx, 0, z - dz), (x + dx, 0, z + dz), .008, m["bike_spoke"]))
        parts.append(bike_tube("hub", (x, -.043, z), (x, .043, z), .025, m["steel"]))

    crank, seat, neck = (-.052, 0, .292), (-.22, 0, .835), (.37, 0, .81)
    for start, end in [(rear, crank), (rear, seat), (crank, seat), (crank, neck), (seat, neck), (front, neck)]:
        parts.append(bike_tube("frame", start, end, .023, m["bike_frame"]))
    seat_post, bar = (-.25, 0, .98), (.335, 0, 1.04)
    parts.extend([
        bike_tube("seat post", seat, seat_post, .018, m["steel"]),
        panel("saddle", (.265, .14, .066), seat_post, m["chair_black"], .032, 1),
        bike_tube("stem", neck, bar, .021, m["steel"]),
        bike_tube("bar", (.335, -.22, 1.04), (.335, .22, 1.04), .022, m["steel"]),
    ])
    for side in (-1, 1):
        parts.append(bike_tube("grip", (.335, side * .14, 1.04), (.335, side * .24, 1.04), .035, m["chair_black"]))
        parts.append(bike_tube("pedal", (-.052, side * .04, .292), (-.052, side * .16, .292), .02, m["metal_dark"]))
    bike = bt.join(parts, "leaning frame")
    bike.rotation_euler.x = math.radians(14)
    return [bike]


def bike_rack(m):
    """Two steel Sheffield hoops with flat mounting feet."""
    parts = []
    radius, bend_height, tube_radius = .38, .44, .037
    for centre in (-.94, .94):
        sections = [(centre + radius, 0, 1, 0)]
        for i in range(9):
            angle = i * math.pi / 8
            nx, nz = math.cos(angle), math.sin(angle)
            sections.append((centre + radius * nx, bend_height + radius * nz, nx, nz))
        sections.append((centre - radius, 0, -1, 0))
        vertices, faces = [], []
        sides = 6
        for x, z, nx, nz in sections:
            for i in range(sides):
                angle = i * math.tau / sides
                radial = tube_radius * math.cos(angle)
                vertices.append((x + radial * nx, tube_radius * math.sin(angle), z + radial * nz))
        for start in range(0, len(vertices) - sides, sides):
            for i in range(sides):
                a, b = start + i, start + (i + 1) % sides
                faces.append((a, b, b + sides, a + sides))
        mesh = bpy.data.meshes.new("hoop")
        mesh.from_pydata(vertices, [], faces)
        parts.append(bt.new_object("hoop", mesh, m["steel"]))
        for side in (-1, 1):
            parts.append(bt.box("foot", (.16, .13, .023), (centre + side * radius, 0, .0115), m["metal_grey"]))
    return parts


def picture(m, square=False):
    """Paint a valley in flat colour inside a slim wooden frame."""
    width, height = (.5, .5) if square else (.9, .6)
    border, depth = .043, .042
    canvas_width, canvas_height = width - 2 * border, height - 2 * border
    paint_offset = .0005  # Keep the canvas and the sun clear of the surfaces underneath.
    canvas_y = -depth / 2 - paint_offset
    frame = panel("frame", (width, depth, height), (0, 0, height / 2), m["wood" if square else "oak"], .032)

    ridge = (.54, .65, .60, .51, .41, .47, .55)
    meadow = (.25, .20, .22, .31, .37, .33, .29)
    sun_x = .75 if square else .25
    if not square:
        ridge, meadow = ridge[::-1], meadow[::-1]

    def profile(heights):
        return [(i / (len(heights) - 1), z) for i, z in enumerate(heights)]

    # Adjacent bands share a profile so colour changes do not get a depth or normal outline.
    bottom, top = profile((0, 0)), profile((1, 1))
    ridge, meadow = profile(ridge), profile(meadow)
    bands = [
        ("picture_sky", ridge + top[::-1]),
        ("picture_ridge", meadow + ridge[::-1]),
        ("picture_meadow", bottom + meadow[::-1]),
    ]
    sun_radius = .056 if square else .071
    sun_sides = 12
    sun = [(sun_x + sun_radius * math.cos(angle) / canvas_width,
            .79 + sun_radius * math.sin(angle) / canvas_height)
           for angle in (math.tau * i / sun_sides for i in range(sun_sides))]

    vertices, faces = [], []
    for outline, y in [(outline, canvas_y) for _, outline in bands] + [(sun, canvas_y - paint_offset)]:
        faces.append(tuple(range(len(vertices), len(vertices) + len(outline))))
        vertices.extend(((x - .5) * canvas_width, y, border + z * canvas_height) for x, z in outline)
    mesh = bpy.data.meshes.new("canvas")
    mesh.from_pydata(vertices, [], faces)
    for colour in [colour for colour, _ in bands] + ["yellow"]:
        mesh.materials.append(m[colour])
    for index, face in enumerate(mesh.polygons):
        face.material_index = index
    return [frame, bt.new_object("canvas", mesh)]


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    m = {name: bt.material(name, color) for name, color in COLORS.items()}

    def export(name, parts):
        model = bt.join(parts, name)
        bt.drop_to_floor(model)
        bt.export_glb(model, args.out, name)
        bpy.data.objects.remove(model)

    for build in (whiteboard, lockers, cupboards, office_tv, mobile_tv, kitchenette, fridge, microwave,
                  server_rack, printer, stand, hand_dryer, drawers, sideboard, laptop,
                  extinguisher, backpack, bottle, cartons, bicycle, bike_rack, picture):
        export(build.__name__, build(m))
    export("square_picture", picture(m, square=True))
    export("blue_bottle", bottle(m, "binder"))
    export("framed_board", whiteboard(m, 1.4, 1, .06, "navy"))
    export("magnetic_board", whiteboard(m, 1.65, 1.2, .08, "navy"))
    export("copier", printer(m, copier=True))
    export("kitchen_shelf", shelving(m, .5, .38, kitchen=True))
    export("bookcase", shelving(m))
    export("wood_bookcase", shelving(m, finish="oak"))
    export("wide_bookcase", shelving(m, 1.95, .38, bays=2))
    export("wide_sideboard", sideboard(m, wide=True))
    export("wide_drawers", drawers(m, wide=True))
    export("dark_drawers", drawers(m, black=True))
    export("coats", stand(m, occupied=True))
    export("white_stand", stand(m, white=True))
    export("white_coats", stand(m, white=True, occupied=True))
    export("coffee", coffee(m))
    for colour in ("blue", "yellow", "grey", "brown"):
        export("sign_" + colour, [panel("sign", (.24, .025, 1.15), (0, 0, .575), m[colour], .111, 3)])
