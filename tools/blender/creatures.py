"""Jointed map agents. Run creatures.py with --out public/models/creature."""
import math
import os
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

HIP_Y, SHOULDER_Y, HEAD_Y = 0.36, 0.74, 0.82
SPECIES = ("cat", "bear", "bunny", "frog")

# Rings from bottom to top (height, radius). Short end rings bevel the chin and crown.
HEAD = [(-1, .32), (-.87, .68), (-.55, .94), (-.13, 1), (.38, .95), (.78, .74), (.96, .44), (1, .18)]
OVAL = [(-1, .28), (-.62, .8), (0, 1), (.62, .8), (1, .28)]
CAPSULE = [(-1, .36), (-.52, .94), (0, 1), (.52, .94), (1, .36)]
DOT = [(-1, .4), (0, 1), (1, .4)]
EAR = [(-1, .92), (-.55, 1), (.74, .36), (1, .14)]
PAW = [(-1, .52), (-.6, 1), (.55, .91), (1, .46)]


def shape(mat, center, radii, profile=OVAL, sides=6, tilt=0, fold=0):
    """Build a tapered, round cross-section in Blender coordinates, front towards -Y."""
    rx, ry, rz = radii
    vertices, faces = [], []
    for z, radius in profile:
        start = len(vertices)
        for i in range(sides):
            angle = math.tau * i / sides
            vertices.append((rx * radius * math.cos(angle), ry * radius * math.sin(angle), z * rz))
            if start:
                a, b = start + i, start + (i + 1) % sides
                faces.append((a - sides, b - sides, b, a))
    faces.extend([tuple(reversed(range(sides))), tuple(range(start, start + sides))])
    mesh = bpy.data.meshes.new("part")
    mesh.from_pydata(vertices, [], faces)
    obj = bt.new_object("part", mesh, mat)
    obj.location = center
    obj.rotation_euler = (fold, tilt, 0)
    return obj


def face(species, body, light, eye, rnd):
    """Keep the features high on the cheeks so they show from the map camera."""
    frog = species == "frog"
    skull = shape(body, (0, 0, .22), (.302 if frog else .285, .245, .203 if frog else .235), HEAD, 16)
    bt.noise_displace(skull, .008, 5, Vector((rnd.random(), 0, 0)))
    parts = [skull]
    for side in (-1, 1):
        x = side * (.146 if frog else .088)
        depth, height = (.217, .458) if frog else (.229, .278)
        parts.extend([
            shape(eye, (x, -depth, height), (.032, .030, .048), CAPSULE, 8),
            shape(light, (x - .004, -depth - .027, height + .022), (.012, .009, .014), DOT),
        ])
        if frog:
            x = side * .164
            parts.extend([
                shape(body, (x, -.058, .411), (.121, .121, .132), sides=10),
                shape(light, (x, -.145, .435), (.088, .062, .094)),
                shape(eye, (side * .045, -.24, .258), (.017, .014, .02), DOT, 6),
            ])
            continue
        fold = 0
        if species == "cat":
            x, z, width, height, tilt, profile = .177, .478, .104, .143, .35, EAR
        elif species == "bear":
            x, z, width, height, tilt, profile = .205, .424, .109, .114, .18, OVAL
        else:
            x, z, width, height, tilt, profile = .139, .536, .083, .201, .32, OVAL
            # One ear folds towards the face, clear of the overhead label.
            if side > 0:
                z -= .04
                fold = .42
        angle = side * tilt + rnd.uniform(-.07, .07)
        parts.extend([
            shape(body, (side * x, 0, z), (width, .084, height), profile, 10, angle, fold),
            shape(light, (side * x, -.05, z - .012), (width * .57, .04, height * .71), profile, 8, angle, fold),
        ])
    if frog:
        parts.append(shape(light, (0, -.173, .16), (.208, .084, .088), sides=12))
    else:
        if species == "cat":
            for side in (-1, 1):
                parts.append(shape(light, (side * .048, -.22, .168), (.067, .055, .061), DOT))
        else:
            width = .122 if species == "bear" else .087
            parts.append(shape(light, (0, -.214, .169), (width, .078, .089), sides=10))
        nose = .052 if species == "bear" else .032
        parts.append(shape(eye, (0, -.286 if species != "cat" else -.269, .21), (nose, .026, nose * .75), DOT))
    return parts


def joint(name, pivot, parts, parent=None):
    """Bake the shapes in joint space, leaving the node origin free to rotate."""
    obj = bt.join(parts, name)
    bt.shade(obj, smooth=True)
    obj.location = pivot
    obj.parent = parent
    return obj


def build(species, body, light, eye, rnd):
    torso = joint("torso", (0, 0, 0), [
        shape(body, (0, 0, .586), (.21, .173, .26), PAW, 12),
        shape(light, (0, -.131, .55), (.134, .066, .152), sides=8),
    ])
    nodes = [torso, joint("head", (0, 0, HEAD_Y), face(species, body, light, eye, rnd), torso)]
    for side, suffix in [(-1, "l"), (1, "r")]:
        nodes.append(joint("arm_" + suffix, (side * .24, 0, SHOULDER_Y), [
            shape(body, (0, 0, -.134), (.073, .075, .174), PAW, tilt=-side * .09),
            shape(light, (side * .013, -.01, -.287), (.07, .074, .076), DOT),
        ], torso))
        nodes.append(joint("leg_" + suffix, (side * .1, 0, HIP_Y), [
            shape(body, (0, 0, -.14), (.089, .085, .193), PAW),
            shape(light, (0, -.039, -.295), (.093, .131, .065), PAW),
        ]))
    if species == "cat":
        base = shape(body, (0, .114, .044), (.057, .058, .18), PAW)
        base.rotation_euler.x = -1.26
        nodes.append(joint("tail", (0, .14, .42), [
            base, shape(body, (0, .256, .162), (.062, .062, .148)),
            shape(light, (0, .248, .29), (.064, .062, .078), DOT),
        ], torso))
    return nodes


if __name__ == "__main__":
    args = bt.parse_args()
    # build-all passes the furniture directory to every generator.
    out = Path(args.out)
    if out.name == "organico":
        out = out.with_name("creature")
    bt.reset_scene()
    body = bt.material("body", "#ff7a66")
    light = bt.material("light", "#fff6e0")
    eye = bt.material("eye", "#1d1a26")
    for index, species in enumerate(SPECIES):
        nodes = build(species, body, light, eye, bt.rng(args.seed, index))
        bt.export_glb(nodes, out, species)
        for node in nodes:
            bpy.data.objects.remove(node)
