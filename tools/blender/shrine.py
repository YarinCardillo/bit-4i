"""The shrine of the roof (zone 10): a stone gate, coursed pillars standing and broken, fallen stones, stone
lanterns, a round ritual floor with a dark monolith and its runes, candles and the offerings (rolled pitch decks,
a cap table, a pitch deck, a cup, a little bell, coins). Also the roof fountain's two-tier basin with its goblet,
which stands on the north lawn. Weathered stone with moss on the top lips, as on t3ssel8r's water shrine.

blender -b --factory-startup --python tools/blender/shrine.py -- --out <dir> [--seed N]
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

BEVEL = 0.025            # two art pixels at 48 px/m, the softest edge the look allows
BASIN_RADIUS = 2.35      # circumradius of the rim's outer octagon (RIM_RADIUS in src/scene/roof-shrine.js)
PLATFORM = (3.0, 0.8, 0.16)  # the wide low step round the rim: outer circumradius, depth, height (BASIN_RADIUS in the map)
RIM = (0.5, 0.42)        # depth, height of a rim stone
STEP = (1.9, 1.5, 0.14)  # inner step ring: outer and inner circumradius, height
CANDLES = ((-0.1, -0.05, 0.2), (0.06, 0.07, 0.14), (0.12, -0.08, 0.09), (-0.05, 0.1, 0.11))  # x, y, height
GOBLET = 1.3             # the goblet's scale on its first profile (rim 1.4 m high, lip 0.72 m)
GATE_SPAN = 2.4          # between the gate's pillar axes
GATE_HEIGHT = 2.8        # top of the pillars


def turned(name, mat, profile, sides=12, rotate=0.0):
    """Revolve (height, radius) pairs from the foot to the top."""
    angles = [math.tau * i / sides + rotate for i in range(sides)]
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


def stone(name, size, centre, mat, turn=0.0, tilt=(0.0, 0.0), bevel=BEVEL):
    obj = bt.box(name, size, centre, mat, bevel=bevel, segments=1)
    obj.rotation_euler = (tilt[0], tilt[1], turn)
    return obj


def lump(name, centre, scale, mat, rnd):
    """A soft lump of moss: a squashed low icosphere, a little uneven."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * scale[0], v.co.y * scale[1], max(v.co.z, -0.2) * scale[2])) * rnd.uniform(0.85, 1.1)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object(name, mesh, mat)
    obj.location = Vector(centre)
    return obj


def octagon_ring(name, outer, inner, height, z, mat):
    """A flat octagonal ring (flats facing the axes' diagonals, as the rim stones)."""
    bm = bmesh.new()
    corners = lambda r, h: [bm.verts.new((r * math.cos((i + 0.5) * math.pi / 4), r * math.sin((i + 0.5) * math.pi / 4), h)) for i in range(8)]
    rings = [corners(outer, z), corners(outer, z + height), corners(inner, z + height), corners(inner, z)]
    for a, b in zip(rings, rings[1:] + rings[:1]):
        for k in range(8):
            n = (k + 1) % 8
            bm.faces.new((a[k], a[n], b[n], b[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return bt.new_object(name, mesh, mat)


def curved_beam(name, length, depth, height, z, lift, mat, segments=10):
    """A lintel whose ends sweep up (the gate's top beam): a box cut along its length, bent by lift * (x / half)^2.5."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((length, depth, height)), verts=bm.verts)
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 1e-4],
                              cuts=segments - 1, use_grid_fill=True)
    half = length / 2
    for v in bm.verts:
        t = abs(v.co.x) / half
        v.co.z += z + lift * t ** 2.5 + (0.03 * t if v.co.z > 0 else 0)  # the top flares a little at the ends
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object(name, mesh, mat)
    bt.add_bevel(obj, BEVEL, 1)
    return obj


def gate(m, rnd):
    """A stone gate in the manner of a torii: two tapered pillars on footing stones, a tie beam, a strut and a
    top lintel with swept ends; moss lies on the lintel and round the feet."""
    parts = []
    half = GATE_SPAN / 2
    for side in (-1, 1):
        x = side * half
        foot = turned("foot", m["dark"], [(0, 0.27), (0.12, 0.27), (0.2, 0.22), (0.2, 0.18)], sides=8, rotate=math.pi / 8)
        foot.location.x = x
        pillar = turned("pillar", m["stone"], [(0.18, 0.17), (GATE_HEIGHT, 0.145)], sides=10)
        pillar.location.x = x
        parts += [foot, pillar]
        for k in range(3):
            a = rnd.uniform(0, math.tau)
            parts.append(lump("moss", (x + 0.24 * math.cos(a), 0.24 * math.sin(a), 0.03), (0.16, 0.12, 0.08), m["moss"], rnd))
    parts.append(stone("tie", (GATE_SPAN + 0.6, 0.15, 0.2), (0, 0, 2.2), m["stone"]))
    parts.append(stone("strut", (0.2, 0.13, 0.42), (0, 0, 2.5), m["dark"]))
    parts.append(stone("under", (GATE_SPAN + 0.75, 0.24, 0.16), (0, 0, GATE_HEIGHT + 0.06), m["dark"]))
    parts.append(curved_beam("lintel", GATE_SPAN + 1.3, 0.32, 0.17, GATE_HEIGHT + 0.22, 0.2, m["stone"]))
    # Moss on the lintel's top lip, in patches that thin out toward the swept ends.
    for x in (-1.2, -0.75, -0.2, 0.35, 0.9):
        t = abs(x) / ((GATE_SPAN + 1.3) / 2)
        z = GATE_HEIGHT + 0.22 + 0.085 + 0.2 * t ** 2.5 + 0.03 * t
        parts.append(lump("moss", (x, rnd.uniform(-0.03, 0.03), z), (rnd.uniform(0.18, 0.3), 0.15, 0.05), m["moss"], rnd))
    # A plaque on the strut, the gate's name board.
    parts.append(stone("plaque", (0.34, 0.05, 0.4), (0, -0.09, 2.5), m["dark"], bevel=0.012))
    return parts


def octagon_of_stones(name, radius, depth, height, mat_for, rnd, cracked=None):
    """Eight dressed stones round an octagon of this outer circumradius, each a little askew; one may be cracked."""
    parts = []
    apothem = (radius - depth / 2) * math.cos(math.pi / 8)
    length = 2 * radius * math.sin(math.pi / 8) * 1.01
    for k in range(8):
        a = k * math.pi / 4
        x, y = math.cos(a) * apothem, math.sin(a) * apothem
        h = height - rnd.uniform(0, 0.04)
        turn = a + math.pi / 2 + rnd.uniform(-0.03, 0.03)
        if k == cracked:  # two pieces, one sunk and tilted
            along = Vector((-math.sin(a), math.cos(a)))
            for s, sink in ((-1, 0.0), (1, 0.05)):
                parts.append(stone(name, (length * 0.49, depth, h), (x + along.x * s * length * 0.255, y + along.y * s * length * 0.255, h / 2 - sink),
                                   mat_for(k), turn, (0.0, s * 0.04)))
        else:
            parts.append(stone(name, (length, depth, h), (x, y, h / 2 - rnd.uniform(0, 0.02)), mat_for(k), turn))
    return parts


def basin(m, rnd):
    """Two tiers as on the reference: a wide low step of eight stones, then the rim of eight taller dressed stones,
    one cracked; a lower step ring inside the water and a turned goblet in the middle. The water is the map's
    shader, not part of the model."""
    parts = octagon_of_stones("platform", PLATFORM[0], PLATFORM[1], PLATFORM[2], lambda k: m["dark"], rnd)
    parts += octagon_of_stones("rim", BASIN_RADIUS, RIM[0], RIM[1], lambda k: m["stone"] if k % 3 else m["light"], rnd, cracked=5)
    apothem = (BASIN_RADIUS - RIM[0] / 2) * math.cos(math.pi / 8)
    for k in (1, 3, 6):  # moss creeping over a joint of the rim and one of the step
        j = k * math.pi / 4 + math.pi / 8
        parts.append(lump("moss", ((apothem + 0.05) * math.cos(j), (apothem + 0.05) * math.sin(j), RIM[1] - 0.02), (0.22, 0.22, 0.06), m["moss"], rnd))
        r = (PLATFORM[0] - PLATFORM[1] / 2) * math.cos(math.pi / 8)
        parts.append(lump("moss", (r * math.cos(j + 0.5), r * math.sin(j + 0.5), PLATFORM[2] - 0.02), (0.25, 0.2, 0.05), m["moss"], rnd))
    parts.append(octagon_ring("step", STEP[0], STEP[1], STEP[2], 0.0, m["dark"]))
    profile = [(0, 0.3), (0.1, 0.3), (0.18, 0.15), (0.62, 0.12), (0.72, 0.24), (0.8, 0.4), (0.92, 0.5), (1.08, 0.55), (1.08, 0.47), (1.02, 0.45)]
    parts.append(turned("goblet", m["dark"], [(z * GOBLET, r * GOBLET) for z, r in profile], sides=12))
    return parts


def rubble(m, rnd):
    """A fallen pillar: four courses lying in a row, apart and askew, and two capstone slabs flat on the grass."""
    parts = []
    for i in range(4):
        parts.append(stone("course", (0.32, 0.5, 0.48), (-0.6 + i * 0.4, i * 0.08, 0.22 - i * 0.02), m["stone"] if i % 2 else m["dark"],
                           rnd.uniform(-0.15, 0.15), (rnd.uniform(-0.12, 0.12), rnd.uniform(-0.15, 0.15))))
    for x, y, turn in ((0.4, -0.75, 0.4), (-0.6, -0.8, -0.25)):
        parts.append(stone("slab", (0.6, 0.55, 0.08), (x, y, 0.04), m["dark"], turn, (rnd.uniform(-0.05, 0.05), 0.0)))
        parts.append(stone("cap", (0.56, 0.5, 0.03), (x, y, 0.095), m["light"], turn, bevel=0.01))
    parts.append(lump("moss", (-0.2, 0.05, 0.47), (0.18, 0.2, 0.05), m["moss"], rnd))
    return parts


def coursed_pillar(m, rnd, height, has_cap):
    """Courses of worn stone, each offset and turned a little, some chipped or ledged (from the study of the
    reference); a wider capital and a mossy capstone, or a broken top."""
    parts = []
    z = 0.0
    while z < height:
        h = rnd.uniform(0.2, 0.34)
        w, d = 0.46 + rnd.uniform(-0.1, 0.1), 0.46 + rnd.uniform(-0.1, 0.1)
        ox, oy = rnd.uniform(-0.07, 0.07), rnd.uniform(-0.07, 0.07)
        mat = m["dark"] if rnd.random() < 0.3 else m["stone"]
        kind = rnd.random()
        turn = rnd.uniform(-0.06, 0.06)
        if kind > 0.55:  # chipped: one corner block lower and set back
            parts.append(stone("course", (w * 0.68, d, h), (ox - w * 0.16, oy, z + h / 2), mat, turn))
            parts.append(stone("chip", (w * 0.32, d * 0.7, h * 0.6), (ox + w * 0.34, oy - d * 0.12, z + h * 0.3), m["stone"], turn))
        else:
            parts.append(stone("course", (w, d, h), (ox, oy, z + h / 2), mat, turn))
            if kind < 0.15:
                parts.append(stone("ledge", (w + 0.08, d + 0.08, 0.05), (ox, oy, z + h - 0.025), m["dark"], turn, bevel=0.012))
        z += h
    if has_cap:
        parts.append(stone("capital", (0.6, 0.6, 0.18), (0, 0, z + 0.09), m["dark"]))
        parts.append(stone("capstone", (0.58, 0.58, 0.06), (0, 0, z + 0.21), m["light"], bevel=0.015))
        parts.append(lump("moss", (0.05, -0.02, z + 0.24), (0.26, 0.24, 0.05), m["moss"], rnd))
    else:
        parts.append(stone("stub", (0.32, 0.5, 0.2), (-0.1, 0, z + 0.1), m["stone"], 0.1))
        parts.append(stone("stub", (0.22, 0.38, 0.1), (0.15, 0.05, z + 0.05), m["stone"], -0.1))
        parts.append(lump("moss", (-0.1, 0, z + 0.2), (0.15, 0.2, 0.05), m["moss"], rnd))
    for k in range(2):
        a = rnd.uniform(0, math.tau)
        parts.append(lump("moss", (0.3 * math.cos(a), 0.3 * math.sin(a), 0.02), (0.18, 0.14, 0.07), m["moss"], rnd))
    return parts


def lantern(m, rnd):
    """A stone lantern: footing, post, platform, a firebox with a lit core seen through four openings, a wide
    hexagonal roof with upturned eaves and a knob, moss on the roof."""
    parts = [
        turned("base", m["dark"], [(0, 0.24), (0.1, 0.24), (0.16, 0.17), (0.16, 0.1)], sides=6),
        turned("post", m["stone"], [(0.16, 0.09), (0.72, 0.08)], sides=6),
        turned("platform", m["dark"], [(0.72, 0.13), (0.78, 0.22), (0.86, 0.22), (0.86, 0.18)], sides=6),
    ]
    for k in range(4):  # firebox corner posts
        a = math.pi / 4 + k * math.pi / 2
        parts.append(stone("jamb", (0.07, 0.07, 0.3), (0.13 * math.cos(a), 0.13 * math.sin(a), 1.01), m["stone"], a, bevel=0.01))
    parts.append(stone("light", (0.18, 0.18, 0.22), (0, 0, 1.0), m["lit"], bevel=0.0))
    parts.append(turned("roof", m["stone"], [(1.15, 0.12), (1.15, 0.36), (1.2, 0.38), (1.24, 0.3), (1.36, 0.1), (1.38, 0.06)], sides=6))
    parts.append(turned("knob", m["dark"], [(1.37, 0.06), (1.42, 0.07), (1.48, 0.05), (1.52, 0.0)], sides=6))
    parts.append(lump("moss", (0.06, 0.04, 1.27), (0.2, 0.18, 0.05), m["moss"], rnd))
    return parts


def offerings(m, rnd):
    """The offerings at the monolith's foot, on a low stone slab, few and large so each reads at 32 art pixels per
    metre: a pitch deck standing on its edge with a blue cover and a rising chart on it, a rolled-up cap table tied
    in red, and gold coins with a dark rim, in a stack and loose."""
    top = 0.08
    parts = [stone("slab", (1.0, 0.5, top), (0, 0, top / 2), m["dark"], bevel=0.015),
             lump("moss", (0.42, 0.18, top), (0.38, 0.16, top), m["moss"], rnd)]
    lean_back = (math.radians(12), 0.0)
    parts.append(stone("cover", (0.46, 0.05, 0.34), (-0.12, 0.1, top + 0.17), m["cover"], 0.06, lean_back, bevel=0.0))
    parts.append(stone("page", (0.4, 0.012, 0.28), (-0.12, 0.07, top + 0.17), m["paper"], 0.06, lean_back, bevel=0.0))
    for i, h in enumerate((0.07, 0.12, 0.18)):  # the chart on the page
        parts.append(stone("chart", (0.06, 0.012, h), (-0.24 + i * 0.1, 0.06, top + 0.06 + h / 2), m["ribbon"], 0.06, lean_back, bevel=0.0))
    for o in (bt.cylinder("captable", 0.09, 0.5, (0, 0, 0), m["paper"], vertices=8), bt.cylinder("tie", 0.095, 0.07, (0, 0, 0), m["ribbon"], vertices=8)):
        o.rotation_euler = (0, math.pi / 2, 0.15)
        o.location = (0.05, -0.14, top + 0.09)
        parts.append(o)
    for x, y, n in ((0.36, 0.08, 3), (0.22, 0.17, 1), (0.42, -0.12, 1), (-0.4, -0.15, 1)):  # coins: dark rim, gold face
        for k in range(n):
            z = top + 0.017 + k * 0.034
            parts.append(bt.cylinder("coin", 0.075, 0.032, (x, y, z), m["coin_edge"], vertices=10))
            parts.append(bt.cylinder("coin", 0.06, 0.034, (x, y, z), m["bronze"], vertices=10))
    return parts


def candles(m, rnd):
    """A cluster of floor candles on a flat stone. The flames are the map's procedural fire, drawn at the wicks
    (CANDLE_WICKS in src/scene/roof-shrine.js), so the model carries wax only."""
    parts = [stone("base", (0.42, 0.34, 0.06), (0, 0, 0.03), m["dark"], bevel=0.015)]
    for x, y, h in CANDLES:
        parts.append(bt.cylinder("candle", 0.03, h, (x, y, 0.06 + h / 2), m["wax"], vertices=6))
        parts.append(stone("wick", (0.008, 0.008, 0.02), (x, y, 0.06 + h + 0.01), m["dark"], bevel=0.0))
    return parts


DAIS = (2.8, 0.1)  # radius, height of the round stone floor the monolith stands on (DAIS in src/scene/roof-shrine.js)


def dais(m, rnd):
    """The ritual floor: a low round platform of dark dressed stone with a soft edge. Its engraving (rings and
    glyphs) is drawn by the map on its flat top."""
    obj = turned("dais", m["dark"], [(0, DAIS[0] - 0.04), (0.03, DAIS[0]), (DAIS[1] - 0.025, DAIS[0]), (DAIS[1], DAIS[0] - 0.03)], sides=24)
    return [obj] + [lump("moss", (DAIS[0] * 0.98 * math.cos(a), DAIS[0] * 0.98 * math.sin(a), 0.02), (0.22, 0.16, 0.06), m["moss"], rnd)
                    for a in (0.7, 2.9, 4.4)]


MONOLITH = (1.15, 0.72, 0.56, 3.2)  # width at the foot and at the top, depth, height
LEAN = 0.12                         # how far the top leans toward +x, metres
RUNE = (0.03, 0.03)                 # the glowing core: stroke width, how far it stands proud of the face
RUNE_HALO = (0.1, 0.015)            # the soft glow round each stroke, behind the core
FRONT = -MONOLITH[2] / 2            # the engraved face (three.js +Z) stays a plane at this y


def monolith_width(z):
    return MONOLITH[0] + (MONOLITH[1] - MONOLITH[0]) * z / MONOLITH[3]


def lean(z):
    return LEAN * z / MONOLITH[3]


def is_engraved(co):
    """On the front plane or the west side, where the runes lie: these faces keep (almost) flat."""
    return co.y < FRONT + 0.005 or co.x - lean(co.z) < -monolith_width(co.z) / 2 + 0.005


def monolith(m, rnd):
    """An ancient standing stone, after t3ssel8r's rocks and ruins (ERA7, ZsMH): eight-sided rings tapering upward
    with a slight lean, a rough-hewn top, the sides displaced by noise, a Boolean chip off the top east corner,
    faces in three tones, two cracks and moss at the foot and on the top. The front and the west side stay
    nearly flat for the engravings."""
    from mathutils import noise
    bm = bmesh.new()
    rings = []
    for i, z in enumerate((0.0, 0.45, 0.9, 1.35, 1.8, 2.25, 2.7, None)):
        last = z is None
        half = monolith_width(2.7 if last else z) / 2
        back = MONOLITH[2] / 2 + rnd.uniform(-0.05, 0.03)
        points = ((-half, FRONT), (0.0, FRONT), (half, FRONT), (half + rnd.uniform(-0.03, 0.04), 0.0), (half, back), (0.0, back + rnd.uniform(-0.03, 0.03)), (-half, back), (-half, 0.0))
        ring = []
        for k, (x, y) in enumerate(points):
            zz = MONOLITH[3] - rnd.uniform(0.0, 0.32) - (0.18 if k in (2, 3, 4) else 0.0) if last else z
            ring.append(bm.verts.new((x + lean(zz), y, zz)))
        rings.append(ring)
    for lower, upper in zip(rings, rings[1:]):
        for k in range(8):
            n = (k + 1) % 8
            bm.faces.new((lower[k], lower[n], upper[n], upper[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if not (is_engraved(e.verts[0].co) and is_engraved(e.verts[1].co))], cuts=1, use_grid_fill=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    offset = Vector((rnd.uniform(-50, 50), rnd.uniform(-50, 50), rnd.uniform(-50, 50)))
    for v in bm.verts:
        if not is_engraved(v.co) and v.co.z > 0.01:
            v.co += v.normal * noise.fractal(v.co * 2.2 + offset, 0.5, 2.0, 3) * 0.07
    mesh = bpy.data.meshes.new("monolith")
    bm.to_mesh(mesh)
    bm.free()
    obj = bt.new_object("monolith", mesh, m["monolith"])
    top = MONOLITH[3] - 0.2
    chip = bt.box("chip", (0.42, 0.5, 0.5), (monolith_width(top) / 2 + lean(top), 0.05, top + 0.12), m["monolith"])
    chip.rotation_euler = (math.radians(25), math.radians(-35), math.radians(15))
    cut = obj.modifiers.new("Chip", "BOOLEAN")
    cut.operation, cut.solver, cut.object = "DIFFERENCE", "EXACT", chip
    bt.apply_modifiers(obj)
    bpy.data.objects.remove(chip)
    for mat in (m["monolith_light"], m["monolith_dark"]):
        obj.data.materials.append(mat)
    for poly in obj.data.polygons:  # three tones from a low-frequency noise, the top faces lighter
        tone = noise.noise(Vector(poly.center) * 1.6 + offset)
        poly.material_index = 1 if poly.normal.z > 0.6 or tone > 0.25 else 2 if tone < -0.2 else 0
    cracks = []
    for size, at, turn in (((0.025, 0.012, 0.55), (0.38, FRONT - 0.004, 0.4), (0.0, 0.25, 0.0)),
                           ((0.012, 0.025, 0.7), (-monolith_width(2.0) / 2 + lean(2.0) - 0.004, 0.12, 1.95), (0.3, 0.0, 0.0))):
        cracks.append(stone("crack", size, at, m["crack"], bevel=0.0))
        cracks[-1].rotation_euler = turn
    moss = [lump("moss", (x, y, 0.03), (0.3, 0.2, 0.09), m["moss"], rnd) for x, y in ((-0.5, 0.15), (0.45, 0.25), (0.05, 0.32), (-0.3, -0.33))]
    moss.append(lump("moss", (lean(MONOLITH[3]) - 0.1, 0.05, MONOLITH[3] - 0.3), (0.26, 0.24, 0.07), m["moss"], rnd))
    return [obj] + cracks + moss


def runes(m, width, proud, mat):
    """The engravings of the monolith, drawn like runes, one stroke a thin bar proud of the face, following its
    lean: on the front a pitch deck, a rising chart and a rocket with marks beside them; on the west side a column
    of marks. Built twice, a thin core and a wider halo behind it, as models of their own on the monolith's origin,
    so the map can make them glow."""
    front = FRONT - proud / 2
    parts = []

    def stroke(x0, z0, x1, z1):
        z = (z0 + z1) / 2
        bar = stone("rune", (math.hypot(x1 - x0, z1 - z0) + width, proud, width), ((x0 + x1) / 2 + lean(z), front, z), mat, bevel=0.0)
        bar.rotation_euler = (0.0, -math.atan2(z1 - z0, x1 - x0), 0.0)
        parts.append(bar)

    def path(*points):
        for (x0, z0), (x1, z1) in zip(points, points[1:]):
            stroke(x0, z0, x1, z1)

    path((-0.28, 0.48), (0.28, 0.48), (0.28, 0.86), (-0.28, 0.86), (-0.28, 0.48))  # pitch deck: the slide
    for z, length in ((0.76, 0.32), (0.67, 0.4), (0.58, 0.24)):
        stroke(-0.18, z, -0.18 + length, z)
    path((0.0, 0.48), (0.0, 0.36))
    path((-0.12, 0.3), (0.0, 0.36), (0.12, 0.3))
    path((-0.3, 1.82), (-0.3, 1.2), (0.32, 1.2))  # rising chart: axes, a climbing line, an arrowhead
    path((-0.22, 1.3), (-0.08, 1.45), (0.04, 1.38), (0.24, 1.72))
    path((0.12, 1.72), (0.24, 1.72), (0.24, 1.6))
    path((-0.08, 2.12), (-0.08, 2.58), (0.0, 2.78), (0.08, 2.58), (0.08, 2.12), (-0.08, 2.12))  # rocket
    path((-0.08, 2.24), (-0.2, 2.06), (-0.2, 2.0))
    path((0.08, 2.24), (0.2, 2.06), (0.2, 2.0))
    stroke(0.0, 2.38, 0.0, 2.44)
    for x in (-0.06, 0.0, 0.06):
        stroke(x, 2.02 - abs(x), x, 1.92 - abs(x) * 2)
    for side in (-1, 1):  # marks beside the glyphs, inside the tapering face
        for k, z in enumerate((0.55, 0.95, 1.4, 1.9, 2.35)):
            x = side * (monolith_width(z) / 2 - 0.1)
            stroke(x, z, x, z + 0.12) if (k + (side > 0)) % 2 else stroke(x - 0.05, z + 0.06, x + 0.05, z + 0.06)
    for k, z in enumerate([0.45 + 0.3 * i for i in range(7)]):  # the west side's column
        x = -monolith_width(z + 0.06) / 2 + lean(z + 0.06) - proud / 2
        parts.append(stone("rune", (proud, 0.14 if k % 2 else width, width if k % 2 else 0.14), (x, 0.0, z + 0.06), mat, bevel=0.0))
    return parts


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    # Stone measured on the reference by day (docs/style-guide.md, "pietra"); moss a step darker than his lawn.
    m = {
        "stone": bt.material("shrine_stone", "#a7a092"), "light": bt.material("shrine_stone_light", "#c2baa7"),
        "dark": bt.material("shrine_stone_dark", "#7e7c7d"), "moss": bt.material("moss", "#8aa85a"),
        "lit": bt.material("lamp_amber", "#ffd77a"), "paper": bt.material("paper", "#f1ede2"),
        "ribbon": bt.material("ribbon", "#b23a3a"), "cup": bt.material("cup", "#e8e2d4"),
        "bronze": bt.material("bronze", "#b98a3c"), "wood": bt.material("wood", "#8a5a3c"), "wax": bt.material("wax", "#efe6cf"),
        "monolith": bt.material("monolith", "#58525f"), "monolith_light": bt.material("monolith_light", "#6c6672"),
        "monolith_dark": bt.material("monolith_dark", "#46414d"), "crack": bt.material("crack", "#2b2731"),
        "rune": bt.material("rune", "#b98cff"), "rune_halo": bt.material("rune_halo", "#7a52c8"),
        "cover": bt.material("deck_cover", "#3f66c9"), "coin_edge": bt.material("coin_edge", "#3a2a14"),
    }
    models = {
        "shrine_gate": lambda rnd: gate(m, rnd), "fountain_basin": lambda rnd: basin(m, rnd),
        "shrine_pillar": lambda rnd: coursed_pillar(m, rnd, 2.1, True), "shrine_pillar_broken": lambda rnd: coursed_pillar(m, rnd, 1.1, False),
        "stone_lantern": lambda rnd: lantern(m, rnd), "shrine_rubble": lambda rnd: rubble(m, rnd), "shrine_offerings": lambda rnd: offerings(m, rnd), "shrine_candles": lambda rnd: candles(m, rnd),
        "shrine_dais": lambda rnd: dais(m, rnd),
    }
    for salt, (name, build) in enumerate(models.items()):
        obj = bt.join(build(bt.rng(args.seed, salt)), name)
        bt.shade(obj, smooth=False)
        if name not in ("fountain_basin", "shrine_dais"):  # these keep their centre (the goblet, the dais's axis)
            bt.drop_to_floor(obj)
        bt.export_glb(obj, args.out, name)
        bpy.data.objects.remove(obj)
    # The monolith and its engravings share one origin (the foot's centre), so neither is dropped or recentred.
    for salt, (name, build) in enumerate((("shrine_monolith", lambda rnd: monolith(m, rnd)), ("shrine_runes", lambda rnd: runes(m, *RUNE, m["rune"])),
                                          ("shrine_runes_halo", lambda rnd: runes(m, *RUNE_HALO, m["rune_halo"]))), start=50):
        obj = bt.join(build(bt.rng(args.seed, salt)), name)
        bt.shade(obj, smooth=False)
        bt.export_glb(obj, args.out, name)
        bpy.data.objects.remove(obj)
