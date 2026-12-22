"""One Quaternius base character, decimated, with recolourable material slots and three clips.

Needs the extracted Universal Base Characters (Standard) and Universal Animation Library (Standard)
packs (both CC0) under $QUATERNIUS_DIR, in the folders `ubc/` and `ual/`.

QUATERNIUS_DIR=<dir> blender -b --factory-startup --python tools/blender/characters.py -- --out <dir>

Output: person.glb with the full 65-bone armature, one mesh with the material slots
skin, hair, top, bottom, shoes (flat colours, no textures) and the clips idle, walk, sit.
"""
import glob
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

BODY_TRIANGLES = 1500
HAIR_TRIANGLES = 220
HAIR_FILE = "Hair_Buzzed"
BODY_FILE = "Superhero_Male_FullBody"
CLIPS = {"Idle_Loop": "idle", "Walk_Loop": "walk", "Sitting_Idle_Loop": "sit"}
MAX_INFLUENCES = 4
LEAF_SUFFIX = "_leaf"

# Which bones colour which material slot. Everything not listed (root, IK helpers) never wins a face.
SLOT_BONES = {
    "skin": ("neck_01", "Head", "lowerarm_", "hand_", "index_", "middle_", "ring_", "pinky_", "thumb_"),
    "top": ("spine_", "clavicle_", "upperarm_"),
    "bottom": ("pelvis", "thigh_", "calf_"),
    "shoes": ("foot_", "ball_"),
}
SLOT_COLORS = {"skin": "#f5cba7", "hair": "#27272a", "top": "#2563eb", "bottom": "#1e293b", "shoes": "#18181b"}


def find(root, pattern):
    hits = glob.glob(os.path.join(root, pattern), recursive=True)
    if len(hits) != 1:
        raise FileNotFoundError(f"expected one match for {pattern} under {root}, got {hits}")
    return hits[0]


def import_gltf(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def slot_of_bone(bone_name):
    for slot, prefixes in SLOT_BONES.items():
        if any(bone_name == p or bone_name.startswith(p) for p in prefixes):
            return slot
    return None


def decimate_keeping_weights(obj, target):
    """Collapse-decimate a skinned mesh (modifiers removed first so the pose is not baked in)."""
    saved = [(m.type, m.object) for m in obj.modifiers if m.type == "ARMATURE"]
    for m in [m for m in obj.modifiers if m.type == "ARMATURE"]:
        obj.modifiers.remove(m)
    bt.decimate_to(obj, target)
    for _, arm in saved:
        mod = obj.modifiers.new("Armature", "ARMATURE")
        mod.object = arm


def limit_and_normalise_weights(obj):
    names = {g.index: g.name for g in obj.vertex_groups}
    for v in obj.data.vertices:
        pairs = sorted(((g.weight, g.group) for g in v.groups), reverse=True)[:MAX_INFLUENCES]
        total = sum(w for w, _ in pairs)
        for g in list(v.groups):
            obj.vertex_groups[g.group].remove([v.index])
        if total <= 0:
            raise ValueError(f"vertex {v.index} lost every bone weight in decimation")
        for w, idx in pairs:
            obj.vertex_groups[names[idx]].add([v.index], w / total, "REPLACE")


def assign_slots(obj, materials):
    """Give each face the slot whose bones carry most of its vertex weight."""
    names = {g.index: g.name for g in obj.vertex_groups}
    index_of = {slot: i for i, slot in enumerate(materials)}
    obj.data.materials.clear()
    for mat in materials.values():
        obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        score = dict.fromkeys(SLOT_BONES, 0.0)
        for vi in poly.vertices:
            for g in obj.data.vertices[vi].groups:
                slot = slot_of_bone(names[g.group])
                if slot:
                    score[slot] += g.weight
        poly.material_index = index_of[max(score, key=score.get)]


def main():
    args = bt.parse_args()
    packs = os.environ["QUATERNIUS_DIR"]
    bt.reset_scene()

    body_objs = import_gltf(find(packs, f"ubc/**/Godot - UE/{BODY_FILE}.gltf"))
    arm = next(o for o in body_objs if o.type == "ARMATURE")
    body = next(o for o in body_objs if o.type == "MESH" and o.name.startswith("SuperHero"))
    hair_objs = import_gltf(find(packs, f"ubc/**/Rigged to Head Bone/glTF*/{HAIR_FILE}.gltf"))
    hair = next(o for o in hair_objs if o.type == "MESH" and o.name == HAIR_FILE)
    anim_objs = import_gltf(find(packs, "ual/**/Unreal-Godot/UAL1_Standard.glb"))

    # Hair follows the body armature; every other imported helper goes.
    hair.parent = arm
    for m in hair.modifiers:
        if m.type == "ARMATURE":
            m.object = arm
    keep = {arm, body, hair}
    for o in body_objs + hair_objs + anim_objs:
        if o not in keep and o.name in bpy.data.objects:
            bpy.data.objects.remove(o)

    decimate_keeping_weights(body, BODY_TRIANGLES)
    decimate_keeping_weights(hair, HAIR_TRIANGLES)
    hair_slot_first = len(body.data.polygons)
    with bpy.context.temp_override(active_object=body, selected_editable_objects=[body, hair], object=body):
        bpy.ops.object.join()
    mesh_obj = body
    mesh_obj.name = "person"
    mesh_obj.data.name = "person"
    for layer in list(mesh_obj.data.uv_layers):
        mesh_obj.data.uv_layers.remove(layer)
    for attr in [a for a in mesh_obj.data.color_attributes]:
        mesh_obj.data.color_attributes.remove(attr)

    materials = {slot: bt.material(slot, color) for slot, color in SLOT_COLORS.items()}
    assign_slots(mesh_obj, materials)
    # The hair polygons are the tail of the joined mesh: they get the hair slot.
    hair_index = list(materials).index("hair")
    for poly in mesh_obj.data.polygons:
        if poly.index >= hair_slot_first:
            poly.material_index = hair_index
    limit_and_normalise_weights(mesh_obj)
    bt.shade(mesh_obj, smooth=True)

    # Clips: copy the three actions from the Animation Library (same bone names) and drop the rest.
    arm.animation_data_create()
    for source, name in CLIPS.items():
        action = bpy.data.actions[source]
        action.name = name
        action.use_fake_user = True
    for action in [a for a in bpy.data.actions if a.name not in CLIPS.values()]:
        bpy.data.actions.remove(action)
    arm.animation_data.action = None  # the exporter writes every fake-user action as a clip
    mesh_obj.location = (0, 0, 0)

    bt.export_glb([arm, mesh_obj], args.out, "person", animations=True)


if __name__ == "__main__":
    main()
