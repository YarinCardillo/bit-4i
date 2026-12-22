"""The courtyard's giant chess: an 8 x 8 board of 0.5 m squares in a timber frame, and the six Staunton
pieces in cream and ebony (turned profiles; the knight a low-poly horse head). The king stands 0.97 m with its cross.

blender -b --factory-startup --python tools/blender/chess.py -- --out <dir>
"""
import math
import os
import sys

import bmesh
import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402
from roof_props import mark_tops, materials, turned, weathered  # noqa: E402

SQUARE = 0.5  # SQUARE in src/scene/roof-chess.js
FRAME = 0.15
SQUARE_TOP = 0.09  # PIECE_FLOOR in src/scene/roof-chess.js
SIDES = 12
QUEEN_SIDES = 10  # the coronet's points take the triangles two sides would
# Pieces shade smooth except across profile corners sharper than this: no lit fold on every ring of the
# lathe, so the faces sit in clean toon bands (the ink pass lights every fold it sees).
SHARP_ANGLE = math.radians(40)
TINY = 0.006  # a closing radius instead of 0, so every top is a real face the boolean can cut
# The foot every piece shares, (height, radius) from the ground; scaled per piece.
FOOT = [(0, 0.17), (0.03, 0.175), (0.06, 0.165), (0.08, 0.14), (0.1, 0.13)]


def foot(scale):
    return [(z * scale, r * scale) for z, r in FOOT]


def ring(name, mat, count, radius, z, size, phase=0.0):
    """count small boxes round a circle, each turned to face out."""
    parts = []
    for i in range(count):
        a = math.tau * i / count + phase
        part = bt.box(name, size, (radius * math.cos(a), radius * math.sin(a), z), mat)
        part.rotation_euler.z = a
        parts.append(part)
    return parts


def cut(obj, cutter):
    """Carve cutter out of obj (exact boolean), then drop the cutter."""
    mod = obj.modifiers.new("Cut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    mod.object = cutter
    bt.apply_modifiers(obj)
    bpy.data.objects.remove(cutter)
    return obj


def pawn(mat):
    return [turned("pawn", mat, foot(0.8) + [(0.22, 0.065), (0.24, 0.1), (0.27, 0.1), (0.29, 0.055), (0.3, 0.065),
                                             (0.33, 0.085), (0.36, 0.09), (0.39, 0.085), (0.42, 0.065), (0.44, 0.04),
                                             (0.455, TINY)], SIDES)]


def rook(mat):
    """A tower with a hollow crown and five merlons round its rim."""
    body = turned("rook", mat, foot(1.0) + [(0.36, 0.105), (0.38, 0.135), (0.41, 0.135), (0.42, 0.145), (0.5, 0.145),
                                            (0.5, 0.1), (0.46, 0.1), (0.46, TINY)], SIDES)
    return [bt.union(body, ring("merlon", mat, 5, 0.115, 0.54, (0.065, 0.1, 0.08)))]


def bishop(mat):
    """A mitre with its slanted cut, closing to a point (a finial ball is a speckle at 48 px/m)."""
    body = turned("bishop", mat, foot(0.95) + [(0.4, 0.075), (0.42, 0.12), (0.45, 0.12), (0.47, 0.07), (0.48, 0.085),
                                               (0.53, 0.112), (0.58, 0.112), (0.63, 0.088), (0.67, 0.05), (0.7, 0.025),
                                               (0.715, TINY)], SIDES)
    slot = bt.box("slot", (0.3, 0.3, 0.045), (0, -0.09, 0.6), mat)  # a slit two thirds deep, slanting across the front
    slot.rotation_euler.y = math.radians(40)
    return [cut(body, slot)]


def queen(mat):
    """A flared crown with a coronet of four points round a low dome."""
    parts = [turned("queen", mat, foot(1.0) + [(0.44, 0.08), (0.46, 0.13), (0.49, 0.13), (0.51, 0.08), (0.6, 0.09),
                                               (0.68, 0.13), (0.7, 0.13), (0.7, 0.095), (0.74, 0.07), (0.76, 0.035),
                                               (0.765, TINY)], QUEEN_SIDES)]
    for i in range(4):  # the coronet's points: four upright blocks, each at least four art pixels at 48 px/m
        a = math.tau * (i + 0.5) / 4
        point = bt.box("point", (0.08, 0.08, 0.08), (0.11 * math.cos(a), 0.11 * math.sin(a), 0.74), mat)
        point.rotation_euler.z = a
        parts.append(point)
    parts.append(turned("ball", mat, [(0.755, TINY), (0.765, 0.03), (0.785, 0.042), (0.81, 0.03), (0.82, TINY)], 8))
    return [bt.union(parts[0], parts[1:])]


def king(mat):
    """A taller crown with a cross on top, its bar across the camera's view (along x)."""
    body = turned("king", mat, foot(1.05) + [(0.46, 0.085), (0.48, 0.14), (0.51, 0.14), (0.53, 0.085), (0.64, 0.1),
                                             (0.7, 0.138), (0.72, 0.138), (0.74, 0.095), (0.76, 0.06), (0.77, 0.03),
                                             (0.775, TINY)], SIDES)
    cross = [bt.box("upright", (0.075, 0.075, 0.2), (0, 0, 0.865), mat),
             bt.box("bar", (0.2, 0.075, 0.07), (0, 0, 0.885), mat)]
    return [bt.union(body, cross)]


# The knight's head in profile, (y, up) with the muzzle toward the model's front (-y): neck, mane, ears,
# forehead, the long nose, the mouth, the jaw and the chest.
HEAD = [(0.12, 0.13), (0.14, 0.28), (0.13, 0.42), (0.09, 0.53), (0.06, 0.6), (0.05, 0.67), (0.01, 0.6),
        (-0.06, 0.57), (-0.2, 0.46), (-0.25, 0.42), (-0.25, 0.35), (-0.21, 0.33), (-0.14, 0.34), (-0.07, 0.38),
        (-0.04, 0.28), (-0.11, 0.2), (-0.1, 0.13)]
HEAD_SHIFT = 0.035  # back a little, so the head and the foot centre on the square together
HEAD_WIDTH = 0.17


def knight(mat):
    """A low-poly horse head on the shared foot: the profile extruded, the muzzle narrowed, edges bevelled."""
    bm = bmesh.new()
    verts = [bm.verts.new((-HEAD_WIDTH / 2, y + HEAD_SHIFT, z)) for y, z in HEAD]
    face = bm.faces.new(verts)
    extruded = bmesh.ops.extrude_face_region(bm, geom=[face])
    moved = [v for v in extruded["geom"] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(HEAD_WIDTH, 0, 0), verts=moved)
    for v in bm.verts:
        if v.co.y < -0.12:  # the muzzle tapers to two thirds
            v.co.x *= 0.68
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("head")
    bm.to_mesh(mesh)
    bm.free()
    head = bt.new_object("head", mesh, mat)
    bt.add_bevel(head, 0.014, 1)
    return [turned("knight", mat, foot(1.0) + [(0.13, 0.12), (0.14, TINY)], SIDES), head]


def frame(m, inner):
    outer = inner + FRAME
    points = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    vertices = [(x * size, y * size, z) for z in (0, SQUARE_TOP) for size in (outer, inner) for x, y in points]
    faces = []
    for i in range(4):
        j = (i + 1) % 4
        faces.extend([
            (i, j, j + 8, i + 8),
            (i + 4, i + 12, j + 12, j + 4),
            (i + 8, j + 8, j + 12, i + 12),
            (i + 4, j + 4, j, i),
        ])
    mesh = bpy.data.meshes.new("frame")
    mesh.from_pydata(vertices, [], faces)
    obj = bt.new_object("frame", mesh, m["oak"])
    bt.add_bevel(obj, 0.01, 1)
    return mark_tops(weathered(obj, m))


def board(m):
    """Eight by eight flush squares in one timber frame."""
    parts = [frame(m, 4 * SQUARE)]
    for i in range(8):
        for j in range(8):
            stone = m["board_light"] if (i + j) % 2 == 0 else m["board_dark"]
            x, y = (i - 4) * SQUARE, (j - 4) * SQUARE
            mesh = bpy.data.meshes.new("tile")
            corners = [(x, y), (x + SQUARE, y), (x + SQUARE, y + SQUARE), (x, y + SQUARE)]
            mesh.from_pydata([(u, v, SQUARE_TOP) for u, v in corners], [], [(0, 1, 2, 3)])
            parts.append(bt.new_object("tile", mesh, stone))
    return parts


if __name__ == "__main__":
    args = bt.parse_args()
    bt.reset_scene()
    m = materials()
    models = {"chess_board": board(m)}
    for colour in ("cream", "ebony"):
        for name, piece in (("pawn", pawn), ("rook", rook), ("knight", knight), ("bishop", bishop), ("queen", queen), ("king", king)):
            models[f"chess_{name}_{colour}"] = piece(m[f"chess_{colour}"])
    for name, parts in models.items():
        obj = bt.join(parts, name)
        bt.open_underside(obj)
        if name != "chess_board":
            bt.shade(obj, smooth=True)
            obj.data.set_sharp_from_angle(angle=SHARP_ANGLE)
        bt.drop_to_floor(obj)
        bt.export_glb(obj, args.out, name)
        bpy.data.objects.remove(obj)
