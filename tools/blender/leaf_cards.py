"""Seeded leaf-card layouts and quad export for the roof models."""
import math
import random
from dataclasses import dataclass

MIN_CARD_METRES = 3 / 48
UVS = ((0, 0), (1, 0), (1, 1), (0, 1))


def unit(vector):
    length = math.hypot(*vector)
    return tuple(value / length for value in vector)


# VIEW_FROM in camera-rig.js, converted to Blender axes (X, -Z, Y).
CAMERA = unit((-24.0374, -21.3273, 28.4594))
RIGHT = unit((-CAMERA[1], CAMERA[0], 0))
UP = (-CAMERA[2] * RIGHT[1], CAMERA[2] * RIGHT[0],
      CAMERA[0] * RIGHT[1] - CAMERA[1] * RIGHT[0])


@dataclass(frozen=True)
class Card:
    centre: tuple
    proxy_centre: tuple
    roll: float
    width: float
    height: float
    band: int
    uv_offset: tuple = (0, 0)


def tree_cards(centre, vertices, seed):
    """Place twelve broad sprays around the crown rim, leaving its solid interior visible."""
    rng = random.Random(seed)
    low, high = min(p[2] for p in vertices), max(p[2] for p in vertices)
    depth = max(sum((p - c) * n for p, c, n in zip(point, centre, CAMERA)) for point in vertices)
    cards = []
    for index in range(12):
        roll = index * math.tau / 12 + rng.uniform(-0.1, 0.1)
        outward = tuple(math.sin(roll) * x + math.cos(roll) * y for x, y in zip(RIGHT, UP))
        rim = max(vertices, key=lambda point: sum(p * d for p, d in zip(point, outward)))
        radius = sum((p - c) * d for p, c, d in zip(rim, centre, outward))
        height = max(MIN_CARD_METRES, radius * rng.uniform(0.53, 0.63))
        anchor = tuple(c + 0.73 * radius * d + 0.45 * depth * n for c, d, n in zip(centre, outward, CAMERA))
        level = (rim[2] - low) / (high - low)
        band = 0 if level < 0.3 else 1 if level < 0.7 else 2
        position = ",".join(str(round(value * 1000)) for value in anchor)
        clump_rng = random.Random(f"{seed}:{position}")
        roll += clump_rng.uniform(-0.24, 0.24)
        uv_offset = (clump_rng.uniform(-0.1, 0.1), clump_rng.uniform(-0.1, 0.1))
        cards.append(Card(anchor, centre, roll, height * 1.3, height, band, uv_offset))
    return cards


def card_corners(card):
    """Return each quad corner and the radial normal of its clump's smooth proxy."""
    c, s = math.cos(card.roll), math.sin(card.roll)
    across = tuple((c * x - s * y) * card.width for x, y in zip(RIGHT, UP))
    up = tuple((s * x + c * y) * card.height for x, y in zip(RIGHT, UP))
    corners = []
    for u, v in UVS:
        point = tuple(p + (u - 0.5) * x + (v - 0.5) * y for p, x, y in zip(card.centre, across, up))
        corners.append((point, unit(tuple(p - c for p, c in zip(point, card.proxy_centre)))))
    return corners


def build_cards(cards):
    """Export one mesh with UVs and three palette materials. Back faces keep the same proxy normals."""
    import bt_common as bt
    import bpy

    vertices, faces, normals = [], [], []
    bands = (("card_leaf_dark", "#35594a"), ("card_leaf", "#4d7d55"), ("card_leaf_light", "#86b05e"))
    for card in cards:
        points, radial_normals = zip(*card_corners(card))
        base = len(vertices)
        # Duplicate the vertices so Blender keeps opposite windings as distinct polygons.
        vertices.extend(points * 2)
        normals.extend(radial_normals * 2)
        faces.extend(((base, base + 1, base + 2, base + 3), (base + 7, base + 6, base + 5, base + 4)))

    mesh = bpy.data.meshes.new("leaf_cards")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bt.new_object("leaf_cards", mesh)
    for name, colour in bands:
        mesh.materials.append(bt.material(name, colour))
    uv = mesh.uv_layers.new(name="UVMap")
    loop_normals = [None] * len(mesh.loops)
    for face in mesh.polygons:
        card = cards[face.index // 2]
        face.material_index = card.band
        face.use_smooth = True
        for loop_index in face.loop_indices:
            vertex_index = mesh.loops[loop_index].vertex_index
            u, v = UVS[vertex_index % 4]
            du, dv = card.uv_offset
            uv.data[loop_index].uv = (u + du, v + dv)
            loop_normals[loop_index] = normals[vertex_index]
    mesh.normals_split_custom_set(loop_normals)
    return obj
