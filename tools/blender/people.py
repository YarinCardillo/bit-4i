"""Three people for the office, modelled from shared parts onto the 65-bone skeleton of person.glb.

blender -b --factory-startup --python tools/blender/people.py -- --out public/models/organico

The skeleton and the idle, walk and sit clips come from person.glb (in --out when characters.py has just built
it, else the one in public/models/organico); its muscular body is dropped. Each person is one mesh of tapered, rounded volumes (lofted rings,
no boxes) in the material slots skin, hair, top, bottom, shoes: flat colours, no textures, no drawn face. A
person differs from the others in height, build, hair, clothes and colours; the parts (limbs, torso, boots, hair
kinds) are shared. Output: person_<name>.glb for every name in PEOPLE. Deterministic: no randomness.

An office's own person is a script of its folder that calls build_person and finish with one more spec. Besides the measures it
may hold functions: `under_top` (a layer over the torso), `extras` (parts after the hair) and `own_clip` (one more clip).
"""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bt_common as bt  # noqa: E402

REPO_RIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "models", "organico", "person.glb")
MAX_TRIANGLES = 1500  # the target is about 1200; docs/making-models.md allows 2,000 for a character
SLOTS = ("skin", "hair", "top", "bottom", "shoes")  # a person may add more (spec "extra_slots"): the game merges them into vertex colours
SIDES = (("l", 1), ("r", -1))
SIDES_N = 8
MAX_INFLUENCES = 4

# Rest-pose landmarks of the skeleton (metres, T-pose, front at -y) the parts are modelled around.
HIP_Z, KNEE_Z, ANKLE_Z = 0.971, 0.542, 0.086
SHOULDER_X, ELBOW_X, WRIST_X, HAND_END_X = 0.212, 0.463, 0.706, 0.80
BALL_Y, TOE_LENGTH = -0.02, 0.05  # the ball joint of the foot and the toe bone, skeleton space (the packaged rig: -0.055, 0.08)
ARM_SHIFT_Y = -0.04  # the arms move this far forward: the original sits at the back of the chest
ARM_Z, ARM_Y = 1.456, 0.068 + ARM_SHIFT_Y
NECK_Z, HEAD_Z = 1.52, 1.60
HEAD_BOTTOM_Z, HEAD_TOP_Z = 1.53, 1.835

# What differs between them. `width` thins or widens torso and limbs, `shoulder`/`hip` are how far the arm and leg
# chains move in from the original body, `height` scales everything (1 is the 1.68 m skeleton).
PEOPLE = {
    "tuft": dict(
        height=0.93, width=0.96, shoulder=0.045, hip=0.02, bust=0.0, waist=0.92, hips=0.95,
        skin="#c9a07c", hair="#d9d4c8", top="#7d8f6e", bottom="#6f5842", shoes="#5a3f2b",
        hair_kind="tuft", sleeves="rolled", top_hem=0.9, legwear="trousers", boot_height=0.34,
        idle=dict(elbow=(13, 10), hand_dy=0.02, step=4),
    ),
    "stocky": dict(
        height=0.85, width=1.3, shoulder=0.02, hip=0.0, bust=0.0, waist=1.12, hips=1.05,
        skin="#7a5238", hair="#2a1d17", top="#d2a64a", bottom="#5b6a7a", shoes="#e8e2d4",
        hair_kind="puff", sleeves="short", top_hem=0.93, legwear="shorts", boot_height=0.0,
        idle=dict(elbow=(10, 12), hand_dy=-0.01, step=-2),
    ),
    "ponytail": dict(
        height=0.88, width=0.82, shoulder=0.085, hip=0.03, bust=0.014, waist=0.85, hips=1.12,
        skin="#efc9a8", hair="#9a4b2c", top="#b7664a", bottom="#3d4a5e", shoes="#3a2a24",
        hair_kind="ponytail", sleeves="threequarter", top_hem=0.98, legwear="skirt", boot_height=0.26,
        idle=dict(elbow=(14, 15), hand_dy=0.01, step=0),
    ),
}


def slot_names(spec):
    return SLOTS + tuple(spec.get("extra_slots", ()))


def smoothstep(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def blend(t, cuts, names, half):
    """Weights along a chain of bones: names[i] hands over to names[i+1] around cuts[i], over +-half."""
    shifts = [smoothstep((t - (c - half)) / (2 * half)) for c in cuts]
    weights = {names[0]: 1.0 - shifts[0]}
    for i in range(1, len(names) - 1):
        weights[names[i]] = shifts[i - 1] - shifts[i]
    weights[names[-1]] = shifts[-1]
    return {n: w for n, w in weights.items() if w > 1e-4}


class Builder:
    """Collects every part of one person in a single bmesh with its bone weights and material slots."""

    def __init__(self, slots=None, names=SLOTS):
        self.names = names
        self.slots = slots or {}  # part -> slot, where a person shares a colour between parts
        self.bm = bmesh.new()
        self.deform = self.bm.verts.layers.deform.verify()
        self.groups = {}

    def group(self, name):
        return self.groups.setdefault(name, len(self.groups))

    def vert(self, point, weights):
        v = self.bm.verts.new(point)
        total = sum(weights.values())
        for name, w in sorted(weights.items(), key=lambda kv: -kv[1])[:MAX_INFLUENCES]:
            v[self.deform][self.group(name)] = w / total
        return v

    def loft(self, rings, frame, weigh, slot, caps=(True, True), phase=math.pi / SIDES_N, sides=SIDES_N):
        """A tube through rings (centre, radius along frame[0], radius along frame[1]); caps close the ends."""
        grid = []
        for index, (centre, ru, rv) in enumerate(rings):
            u, v = frame(index) if callable(frame) else frame
            row = []
            for k in range(sides):
                a = phase + 2 * math.pi * k / sides
                p = centre + u * (math.cos(a) * ru) + v * (math.sin(a) * rv)
                row.append(self.vert(p, weigh(p)))
            grid.append(row)
        middle = sum((r[0] for r in rings), Vector()) / len(rings)
        faces = []
        for i in range(len(grid) - 1):
            a, b = grid[i], grid[i + 1]
            axis_point = (rings[i][0] + rings[i + 1][0]) / 2
            for k in range(sides):
                faces.append(self.face([a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]], slot, axis_point))
        for row, index, wanted in ((grid[0], 0, caps[0]), (grid[-1], -1, caps[1])):
            if wanted:
                centre = rings[index][0]
                c = self.vert(centre, weigh(centre))
                for k in range(sides):
                    faces.append(self.face([c, row[k], row[(k + 1) % sides]], slot, middle))
        return faces

    def face(self, verts, slot, outward_of):
        """A smooth face whose normal points away from outward_of (so every tube is outside-out)."""
        pts = [v.co for v in verts]
        normal = (pts[1] - pts[0]).cross(pts[-1] - pts[0])
        centre = sum(pts, Vector()) / len(pts)
        if normal.dot(centre - outward_of) < 0:
            verts = verts[::-1]
        f = self.bm.faces.new(verts)
        f.material_index = self.names.index(self.slots.get(slot, slot))
        f.smooth = True
        return f

    def to_object(self, name):
        mesh = bpy.data.meshes.new(name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        for gname, index in self.groups.items():
            obj.vertex_groups.new(name=gname)
            assert obj.vertex_groups[gname].index == index
        return obj


X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def spec_rings(rows, centre_xy=(0.0, 0.0)):
    """Rings stacked along z from (z, rx, ry[, dy]) rows."""
    return [(Vector((centre_xy[0], centre_xy[1] + (r[3] if len(r) > 3 else 0.0), r[0])), r[1], r[2]) for r in rows]


# ---------------------------------------------------------------------------------------------------------------
# The rig
# ---------------------------------------------------------------------------------------------------------------

def import_rig(path):
    bt.reset_scene()
    bpy.ops.import_scene.gltf(filepath=path)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    for o in [o for o in bpy.data.objects if o.type != "ARMATURE"]:
        bpy.data.objects.remove(o)
    arm.animation_data.action = None
    for track in list(arm.animation_data.nla_tracks):
        arm.animation_data.nla_tracks.remove(track)
    for action in bpy.data.actions:
        action.use_fake_user = True
    return arm


def fit_rig(arm, spec):
    """Move the arm and leg chains in (slim shoulders and hips) and forward, then scale the rig and its pelvis motion."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    edit = arm.data.edit_bones
    for bone in edit:
        bone.use_connect = False
    for suffix, sign in SIDES:
        clavicle, thigh = edit[f"clavicle_{suffix}"], edit[f"thigh_{suffix}"]
        for bone in clavicle.children_recursive:
            shift_bone(bone, -sign * spec["shoulder"], ARM_SHIFT_Y)
        # the clavicle keeps its head and ends where the shoulder now is
        clavicle.tail = clavicle.tail + Vector((-sign * spec["shoulder"], ARM_SHIFT_Y, 0))
        for bone in (thigh, *thigh.children_recursive):
            shift_bone(bone, -sign * spec["hip"], 0.0)
    for suffix, _ in SIDES:  # a shorter foot: the ball joint, where the toe rolls, moves back towards the ankle
        foot, ball = edit[f"foot_{suffix}"], edit[f"ball_{suffix}"]
        foot.tail = ball.head = Vector((foot.head.x, BALL_Y, ball.head.z))
        ball.tail = ball.head + Vector((0, -TOE_LENGTH, 0))
    s = spec["height"]
    for bone in edit:
        bone.head, bone.tail = bone.head * s, bone.tail * s
    bpy.ops.object.mode_set(mode="OBJECT")
    for action in bpy.data.actions:
        for fc in action_curves(action):
            if fc.data_path == 'pose.bones["pelvis"].location':
                for k in fc.keyframe_points:
                    k.co[1] *= s
                    k.handle_left[1] *= s
                    k.handle_right[1] *= s


def shift_bone(bone, dx, dy):
    bone.head = bone.head + Vector((dx, dy, 0))
    bone.tail = bone.tail + Vector((dx, dy, 0))


STANCE_BONES = ("pelvis", "thigh_", "calf_", "foot_", "ball_")


SLOUCH_BONES = ("spine_", "neck_01", "Head")
SLOUCH_KEPT = 0.35  # share of the packaged spine, neck and head lean that stays


def relax_idle(arm):
    """The packaged idle is a wide, bent-knee hero stance with a stooped back: keep its arms and a little of its sway,
    stand the legs and hips straight and the back up."""
    curves = action_curves(bpy.data.actions["idle"])
    for bone in (b.name for b in arm.data.bones if b.name.startswith(SLOUCH_BONES)):
        quat = sorted((fc for fc in curves if fc.data_path == f'pose.bones["{bone}"].rotation_quaternion'), key=lambda fc: fc.array_index)
        for k in range(len(quat[0].keyframe_points)):
            q = Quaternion([fc.keyframe_points[k].co[1] for fc in quat])
            for fc, value in zip(quat, Quaternion().slerp(q, SLOUCH_KEPT)):
                fc.keyframe_points[k].co[1] = fc.keyframe_points[k].handle_left[1] = fc.keyframe_points[k].handle_right[1] = value
    for fc in curves:
        path = fc.data_path
        bone = path.split('"')[1] if path.startswith("pose.bones") else ""
        if not bone.startswith(STANCE_BONES) or path.endswith("scale"):
            continue
        rest = 1.0 if path.endswith("rotation_quaternion") and fc.array_index == 0 else 0.0
        for k in fc.keyframe_points:
            k.co[1] = k.handle_left[1] = k.handle_right[1] = rest


def edit_keys(curves, bone, change):
    """Replace the quaternion of a bone in every keyframe of a clip by change(quaternion)."""
    quat = sorted((fc for fc in curves if fc.data_path == f'pose.bones["{bone}"].rotation_quaternion'), key=lambda fc: fc.array_index)
    for k in range(len(quat[0].keyframe_points)):
        changed = change(Quaternion([fc.keyframe_points[k].co[1] for fc in quat]))
        for fc, value in zip(quat, changed):
            point = fc.keyframe_points[k]
            point.co[1] = point.handle_left[1] = point.handle_right[1] = value


def turn_bone(curves, bone, offset):
    """Turn a bone in every keyframe of a clip by offset (a quaternion in the bone's own axes)."""
    edit_keys(curves, bone, lambda q: q @ offset)


def keep_pitch(curves, bone, share):
    """Keep only a share of the forward and backward bend (the bone's x axis) of a bone, whatever else it does."""
    def change(q):
        e = q.to_euler("XYZ")
        e.x *= share
        return e.to_quaternion()
    edit_keys(curves, bone, change)


# Share of the packaged forward bend that stays in the back, neck and head. The packaged walk leans the chest 18 degrees
# and nods the head; the sitting back leans 11.
UPRIGHT = {
    "walk": {"spine_02": 0.12, "spine_03": 0.12, "neck_01": 0.12, "Head": 0.2},
    "sit": {"spine_02": 0.55, "spine_03": 0.55, "neck_01": 0.55, "Head": 0.6},
}
WALK_ARMS_BACK = -9.5  # degrees: the upright back lifted the swinging arms; this puts their swing back around the vertical
WALK_ELBOW_EASE = -18.0  # degrees less bend in the elbow while walking (the packaged swing bends it 42, now about 25)
WALK_SHOULDER_BACK = -4.0  # degrees about the clavicle's x axis: the shoulders back and down (the relaxed idle has -3.8)


def straighten(clip):
    """An upright back: the chest over the hips, the head up and looking ahead; the shoulders back in the walk."""
    curves = action_curves(bpy.data.actions[clip])
    for bone, share in UPRIGHT[clip].items():
        keep_pitch(curves, bone, share)
    if clip == "walk":
        for suffix, _ in SIDES:
            turn_bone(curves, f"clavicle_{suffix}", Quaternion((1, 0, 0), math.radians(WALK_SHOULDER_BACK)))
            turn_bone(curves, f"upperarm_{suffix}", Quaternion((1, 0, 0), math.radians(WALK_ARMS_BACK)))
            turn_bone(curves, f"lowerarm_{suffix}", Quaternion((1, 0, 0), math.radians(WALK_ELBOW_EASE)))


def shape_walk(spec):
    """A calmer stride (the legs swing by a share of the packaged angles) and the arms held a little out, clear of wide hips."""
    curves = action_curves(bpy.data.actions["walk"])
    if "stride" in spec:
        for bone in ("thigh_l", "thigh_r", "calf_l", "calf_r", "foot_l", "foot_r"):
            edit_keys(curves, bone, lambda q: Quaternion().slerp(q, spec["stride"]))
    if "walk_arm_out" in spec:
        for suffix, sign in SIDES:
            turn_bone(curves, f"upperarm_{suffix}", Quaternion((0, 0, 1), -sign * math.radians(spec["walk_arm_out"])))


def arm_turns(params, sign):
    """The turns of an arm in degrees (swing, inward, elbow bend, elbow inward, forearm roll) as the quaternions of the
    upper arm and the forearm; mirrored on the right side."""
    swing, inward, bend, bend_inward, roll = (math.radians(x) for x in params)
    upper = Quaternion((1, 0, 0), swing) @ Quaternion((0, 0, 1), sign * inward)
    lower = Quaternion((1, 0, 0), bend) @ Quaternion((0, 0, 1), sign * bend_inward) @ Quaternion((0, 1, 0), roll)
    return upper, lower


SOLVE_STEPS = (8, 4, 2, 1, 0.5)  # degrees, coarse to fine


def descend(error, start, free):
    """The params (the free ones moved) that minimise error(params): a coordinate descent, deterministic."""
    best = list(start)
    best_error = error(best)
    for step in SOLVE_STEPS:
        improved = True
        while improved:
            improved = False
            for i in free:
                for delta in (step, -step):
                    trial = best[:i] + [best[i] + delta] + best[i + 1:]
                    trial_error = error(trial)
                    if trial_error < best_error - 1e-9:
                        best, best_error, improved = trial, trial_error, True
    return best


def solve_arms(arm, clip, cost, free, start):
    """Per side, the arm turns (the free ones) that minimise cost(pose bones, suffix, sign) at the first frame of a clip.
    A coordinate descent: deterministic, and a few hundred poses."""
    pose_at(arm, clip, 0)
    bones, solved = arm.pose.bones, {}
    for suffix, sign in SIDES:
        upper, lower = bones[f"upperarm_{suffix}"], bones[f"lowerarm_{suffix}"]
        rest_upper, rest_lower = upper.rotation_quaternion.copy(), lower.rotation_quaternion.copy()

        def error(params):
            upper.rotation_quaternion, lower.rotation_quaternion = (rest @ turn for rest, turn in zip((rest_upper, rest_lower), arm_turns(params, sign)))
            bpy.context.view_layer.update()
            return cost(bones, suffix, sign)
        best = descend(error, start, free)
        upper.rotation_quaternion, lower.rotation_quaternion = rest_upper, rest_lower
        solved[suffix] = best
    return solved


def turn_arms(clip, solved):
    curves = action_curves(bpy.data.actions[clip])
    for suffix, sign in SIDES:
        upper, lower = arm_turns(solved[suffix], sign)
        turn_bone(curves, f"upperarm_{suffix}", upper)
        turn_bone(curves, f"lowerarm_{suffix}", lower)


def shift_weight(spec):
    """One foot a little ahead, the other a little behind: the person's own weight on the idle."""
    curves = action_curves(bpy.data.actions["idle"])
    step = math.radians(spec["idle"]["step"])
    for suffix, share in (("l", 1.0), ("r", -0.5)):
        turn_bone(curves, f"thigh_{suffix}", Quaternion((1, 0, 0), -step * share))
        turn_bone(curves, f"foot_{suffix}", Quaternion((1, 0, 0), step * share))


def leg_top(s):
    """The half width of a leg at the hip (skeleton space), and the x of its axis."""
    cx = 0.114 - s["hip"]
    return min(0.098 * (0.55 + 0.45 * s["width"]) * (0.88 + 0.12 * s["hips"]) * s.get("thigh_k", 1.0), cx - s.get("thigh_gap", 0.008)), cx


ELBOW_WEIGHT = 0.25  # m per radian of elbow bend, against metres of hand misplacement
IDLE_HAND_OFF = 0.03  # the standing hand hangs this far outside the trouser leg
DESK_TOP, SEAT_TOP = 0.76, 0.48  # world heights of the desk top and of the chair seat in the game
HAND_RESTING = 0.03  # a hand's centre above the desk top it rests on
SIT_REACH = 0.46  # the seated wrist's distance ahead of the pelvis: on the desk, just past its edge
SIT_FORWARD = 0.06  # the pelvis sits this far ahead of the chair centre, towards the desk


def elbow_angle(bones, suffix):
    upper = bones[f"lowerarm_{suffix}"].head - bones[f"upperarm_{suffix}"].head
    return upper.angle(bones[f"hand_{suffix}"].head - bones[f"lowerarm_{suffix}"].head)


def pose_arms(arm, spec, seat_height):
    """Arms by what they must do, not by hand-tuned angles. Standing: the hands hang beside the thighs, the elbows bent
    by the person's own few degrees. Seated: the forearms level, the hands flat on the desk top. Turns of the packaged
    clips, no new clip."""
    scale = spec["height"]
    top, cx = leg_top(spec)
    idle = spec["idle"]
    elbow = dict(zip((s for s, _ in SIDES), idle["elbow"]))

    def standing_cost(bones, suffix, sign):
        hand, thigh = bones[f"hand_{suffix}"].head, bones[f"thigh_{suffix}"].head
        error = math.radians(math.degrees(elbow_angle(bones, suffix)) - elbow[suffix]) * ELBOW_WEIGHT
        return (hand.x - sign * scale * (cx + top * 1.05 + idle.get("hand_off", IDLE_HAND_OFF))) ** 2 + (hand.y - thigh.y - idle["hand_dy"]) ** 2 + error ** 2

    turn_arms("idle", solve_arms(arm, "idle", standing_cost, (0, 1, 2), (0, 0, 0, 0, 0)))
    palm = {s: arm.data.bones[f"hand_{s}"].matrix_local.to_3x3().inverted() @ Vector((0, 0, -1)) for s, _ in SIDES}
    wrist_z = seat_height + DESK_TOP + HAND_RESTING - SEAT_TOP

    def seated_cost(bones, suffix, sign):
        hand, elbow_head = bones[f"hand_{suffix}"], bones[f"lowerarm_{suffix}"].head
        level = elbow_head.z - hand.head.z - 0.01
        flat = (bones[f"hand_{suffix}"].matrix.to_3x3() @ palm[suffix]).z + 1.0
        return ((hand.head.x - sign * 0.17) ** 2 + (hand.head.y - bones["pelvis"].head.y + SIT_REACH) ** 2 + (hand.head.z - wrist_z) ** 2
                + level ** 2 + (0.05 * flat) ** 2 + (0.25 * (abs(elbow_head.x) - 0.2)) ** 2)

    turn_arms("sit", solve_arms(arm, "sit", seated_cost, (0, 1, 2, 3, 4), (40, 10, 0, 0, 0)))
    arm.animation_data.action = None


def action_curves(action):
    if hasattr(action, "fcurves") and len(action.fcurves):
        return list(action.fcurves)
    return [fc for layer in action.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves]


# ---------------------------------------------------------------------------------------------------------------
# The parts. Everything is modelled in skeleton space (1.68 m) and scaled by `height` at the end.
# ---------------------------------------------------------------------------------------------------------------

def torso_rows(s):
    """(z, half width, half depth) of the shirt from the hem to the collar, shaped by the build."""
    w, hips, waist, bust = s["width"], s["hips"], s["waist"], s["bust"]
    hem = s["top_hem"]
    belly = s.get("belly", 0.0)
    hip_outer = (0.114 - s["hip"]) + 0.108 + s.get("hip_extra", 0.0)  # where the legs end sideways under the hem
    rows = [
        (hem, max(0.125 * w * hips + 0.005, hip_outer) + s.get("hem_flare", 0.0), max(0.088 * w + 0.004, SEAT_DEPTH) + s.get("hem_flare", 0.0) / 2),
        (1.03, max(0.125 * w * hips, hip_outer - 0.03), max(0.086 * w, SEAT_DEPTH - 0.02) + 0.75 * belly),
        (1.14, 0.118 * w * waist, 0.08 * w + belly),
        (1.28, 0.13 * w, 0.088 * w + bust + 0.4 * belly),
        (1.40, 0.15 * w, 0.092 * w + bust),
        (1.475, 0.158 * w, 0.082 * w),
        (1.525, 0.075 * w, 0.06),
    ]
    if "trunk" in s:
        rows = rows[:1] + [(z, rx, ry) for z, rx, ry in s["trunk"]]
    return rows


def torso_weight(p):
    return blend(-p.z, (-1.07, -1.178, -1.311, -1.521), ("pelvis", "spine_01", "spine_02", "spine_03", "neck_01"), 0.05)


SEAT_DEPTH = 0.12  # the shirt's half depth at the hem: deep enough to cover the thighs' rounded tops behind
HEM_LIFT = 0.075  # the hem rises this far at the front and the back, so that from above it reads as a straight edge


def build_torso(b, s):
    rows = torso_rows(s)
    faces = b.loft(spec_rings(rows), (X, Y), torso_weight, "top")
    if "under_top" in s:
        s["under_top"](b, rows)
    depth = rows[0][2]
    for v in {v for f in faces for v in f.verts if abs(v.co.z - s["top_hem"]) < 1e-6 and abs(v.co.y) > 1e-6}:
        v.co.z += HEM_LIFT * abs(v.co.y) / depth
    k = s.get("neck_k", 1.0)
    neck = [(1.495, 0.044 * k, 0.046 * k), (1.56, 0.04 * k, 0.043 * k), (1.60, 0.042 * k, 0.045 * k)]
    b.loft(spec_rings(neck), (X, Y), lambda p: blend(-p.z, (-NECK_Z, -HEAD_Z), ("spine_03", "neck_01", "Head"), 0.04), "skin", caps=(False, False))


SLEEVES = {"long": 1.0, "threequarter": 0.8, "rolled": 0.62, "short": 0.34}  # sleeve end, from shoulder to wrist


def piecewise(rows, t):
    """Linear interpolation of (t, value) rows, clamped at both ends."""
    if t <= rows[0][0]:
        return rows[0][1]
    for (t0, v0), (t1, v1) in zip(rows, rows[1:]):
        if t0 <= t <= t1:
            return v0 + (v1 - v0) * (t - t0) / (t1 - t0)
    return rows[-1][1]


def build_arms(b, s):
    base = 0.05 * (0.55 + 0.45 * s["width"]) * s.get("arm_fat", 1.0)
    d = s["shoulder"]
    sx, ex, wx = SHOULDER_X - d, ELBOW_X - d, WRIST_X - d
    radius = [(0.09, 1.0), (sx, 1.1), (ex - 0.03, 0.9), (ex + 0.03, 0.84), (wx, 0.6)]
    end_x = sx + SLEEVES[s["sleeves"]] * (wx - sx)
    for suffix, sign in SIDES:
        names = (f"clavicle_{suffix}", f"upperarm_{suffix}", f"lowerarm_{suffix}", f"hand_{suffix}")

        def weigh(p, names=names):
            return blend(abs(p.x), (sx, ex, wx), names, 0.045)

        def ring(x, scale=1.0, flat=1.0, dz=0.0):
            return (Vector((x * sign, ARM_Y, ARM_Z + dz)), base * piecewise(radius, x) * scale, base * piecewise(radius, x) * scale * flat)
        # Sleeve: from inside the shirt to the cuff, a little wider than the arm; the cuff closes on the arm.
        xs = [x for x, _ in radius if x < end_x - 0.03]
        sleeve = [ring(x, 1.18) for x in xs] + [ring(end_x, 1.18), ring(end_x + 0.004, 0.9)]
        b.loft(sleeve, (Y, Z), weigh, "top", caps=(True, False))
        # Skin arm from inside the cuff, and the hand (a flat mitten) closing the end.
        skin_xs = [end_x - 0.03] + [x for x, _ in radius if x > end_x]
        b.loft([ring(x) for x in skin_xs] + [ring(wx + 0.01, 0.6)], (Y, Z), weigh, "skin", caps=(False, False))
        hand = [(wx, 0.62, 0.6), (wx + 0.035, 0.85, 0.6), (wx + 0.08, 0.76, 0.5), (wx + 0.12, 0.35, 0.3)]
        rings = [(Vector((x * sign, ARM_Y, ARM_Z - 0.012)), base * kw, base * kh) for x, kw, kh in hand]
        b.loft(rings, (Y, Z), lambda p, n=f"hand_{suffix}": {n: 1.0}, "skin", caps=(False, True), sides=6)


def leg_centre(z):
    """The leg's axis in the rest pose: straight down from the hip, leaning back below the knee."""
    return piecewise([(ANKLE_Z, 0.088), (KNEE_Z, 0.036), (HIP_Z, 0.036)], z)


LEG_RADIUS = [(1.0, 0.6), (0.9, 0.96), (0.7, 0.95), (KNEE_Z + 0.03, 0.8), (KNEE_Z - 0.04, 0.74), (0.3, 0.58), (0.17, 0.5)]
STRAIGHT_HEM_Z, STRAIGHT_K = 0.1, 0.84  # straight trousers end just above the shoe, at this share of the hip width
HEM_Z = {"trousers": 0.17, "shorts": 0.66, "skirt": None}


def crotch_weight(p):
    """Between the thighs: the pelvis at the waist, the two thighs lower down, shared by the side of the point."""
    t = blend(-p.z, (-(HIP_Z - 0.05), -0.78), ("pelvis", "mid", "thighs"), 0.06)
    share = t.get("mid", 0.0) + t.get("thighs", 0.0)
    near = smoothstep(abs(p.x) / 0.07)
    side, other = ("l", "r") if p.x > 0 else ("r", "l")
    out = {"pelvis": t.get("pelvis", 0.0), f"thigh_{side}": share * (0.5 + 0.5 * near), f"thigh_{other}": share * (0.5 - 0.5 * near)}
    return {k: v for k, v in out.items() if v > 1e-4}


def build_pelvis(b, s):
    """The seat of the trousers or shorts, joining the two legs under the shirt."""
    w = s["width"]
    rows = [(1.02, 0.118 * w * s["hips"], 0.084 * w), (0.94, 0.13 * w * s["hips"], 0.084 * w), (0.86, 0.135 * w * s["hips"], 0.074 * w),
            (0.78, 0.1 * w, 0.058 * w), (0.73, 0.035 * w, 0.035 * w)]
    shirt = [(z, rx, ry) for z, rx, ry in torso_rows(s)]
    rows = [(z, min(rx, 0.93 * piecewise([(r[0], r[1]) for r in shirt], z)) if z > s["top_hem"] else rx,
             min(ry, 0.93 * piecewise([(r[0], r[2]) for r in shirt], z)) if z > s["top_hem"] else ry) for z, rx, ry in rows]
    b.loft(spec_rings(rows), (X, Y), crotch_weight, "bottom", caps=(True, True))


def build_legs(b, s):
    for suffix, sign in SIDES:
        top, cx = leg_top(s)
        cx *= sign
        names = ("pelvis", f"thigh_{suffix}", f"calf_{suffix}", f"foot_{suffix}")

        def weigh(p, names=names):
            return blend(-p.z, (-(HIP_Z - 0.04), -KNEE_Z, -ANKLE_Z), names, 0.05)

        def ring(z, scale=1.0):
            r = top * piecewise([(z_, k) for z_, k in reversed(LEG_RADIUS)], z) * scale
            return (Vector((cx, leg_centre(z), z)), r, r)
        hem = STRAIGHT_HEM_Z if s.get("straight") else HEM_Z[s["legwear"]]
        zs = [z for z, _ in LEG_RADIUS]
        if s.get("straight"):  # straight trousers: the leg does not taper to the shoe
            wide = lambda z: ring(z, max(1.12, STRAIGHT_K / piecewise([(z_, k) for z_, k in reversed(LEG_RADIUS)], z)))
            b.loft([wide(z) for z in zs if z >= hem + 0.03 and z != KNEE_Z + 0.03] + [wide(hem)], (X, Y), weigh, "bottom", caps=(True, False))
        elif hem is not None:
            cloth = [ring(z, 1.12) for z in zs if z >= hem + 0.03] + [ring(hem, 1.12), ring(hem - 0.004, 0.86)]
            b.loft(cloth, (X, Y), weigh, "bottom", caps=(True, False))
        skin_top = hem if hem is not None else SKIRT_HEM_Z
        if s["legwear"] != "trousers":
            into_boot = shaft_top_z(s) - 0.02  # the bare leg stops inside the boot's top: nothing of it can show through a shaft
            b.loft([ring(skin_top + 0.03)] + [ring(z) for z in zs if into_boot < z < skin_top] + [ring(into_boot)], (X, Y), weigh, "skin", caps=(False, False))
        build_boot(b, s, suffix, cx, top)


SKIRT_HEM_Z = 0.72


SHAFT_DEPTH = 1.06  # a shaft is a little deeper front to back than wide: heel to toe is then about 1.5 times its depth
SHAFT_FORWARD = 0.02  # the base of a shaft sits this far ahead of the leg's line, so the heel stays under the ankle


def shaft_top_z(s):
    return ANKLE_Z + s["boot_height"] + 0.04


def build_boot(b, s, suffix, cx, top):
    """A wide shaft from under the hem to the ankle (with a cuff when tall), and a short, high foot with a round toe:
    heel to toe about 1.5 times the shaft's depth."""
    shaft_top = shaft_top_z(s)
    r = top * 0.64
    calf, foot, ball = f"calf_{suffix}", f"foot_{suffix}", f"ball_{suffix}"
    if s["legwear"] == "trousers":  # the trouser leg covers the top of the shaft: no cuff to ring the knee
        rows = [(shaft_top, 1.0), (ANKLE_Z + 0.02, 0.96), (ANKLE_Z - 0.03, 1.05)]
    elif s["boot_height"] > 0.15:  # bare legs: a low cuff, barely wider than the leg
        rows = [(shaft_top, 1.1), (shaft_top - 0.04, 1.1), (shaft_top - 0.05, 1.04), (ANKLE_Z + 0.02, 0.96), (ANKLE_Z - 0.03, 1.05)]
    else:
        rows = [(shaft_top, 1.18), (ANKLE_Z + 0.02, 1.0), (ANKLE_Z - 0.03, 1.05)]

    def axis(z):
        return Vector((cx, leg_centre(z) - SHAFT_FORWARD * max(0.0, 1 - (z - ANKLE_Z) / (shaft_top - ANKLE_Z)), z))
    if s.get("straight"):  # the straight trouser leg covers the shaft: only the foot shows
        return build_foot(b, suffix, cx, r)
    shaft = [(axis(z), r * k, r * k * SHAFT_DEPTH) for z, k in rows]
    leg_r = top * piecewise([(z_, k_) for z_, k_ in reversed(LEG_RADIUS)], shaft_top)
    # the rim closes onto the leg (or the trouser) above it
    shaft.insert(0, (Vector((cx, leg_centre(shaft_top), shaft_top + 0.005)), leg_r * 0.9, leg_r * 0.9))
    b.loft(shaft, (X, Y), lambda p: blend(-p.z, (-ANKLE_Z,), (calf, foot), 0.04), "shoes", caps=(True, False))
    build_foot(b, suffix, cx, r)


def build_foot(b, suffix, cx, r):
    foot, ball = f"foot_{suffix}", f"ball_{suffix}"
    # Foot along -y: heel under the back of the shaft, a high instep, a round toe a little past the ball joint; the sole is flat at z = 0.
    rows = [(0.115, 0.82, 0.8), (0.075, 1.1, 1.12), (0.025, 1.12, 1.18), (-0.01, 1.0, 0.9), (-0.045, 0.66, 0.5)]
    rings = [(Vector((cx, y, 0.036 * kz + 0.01)), r * kx, 0.036 * kz + 0.01) for y, kx, kz in rows]

    def foot_weight(p):
        return blend(-p.y, (-BALL_Y,), (foot, ball), 0.03)
    b.loft(rings, (X, Z), foot_weight, "shoes", caps=(True, True))


# --- heads and hair ---------------------------------------------------------------------------------------------

def head_rows(s=None):
    jaw = (s or {}).get("jaw", (1.0, 1.0, 1.0))  # a fuller lower face: a rounder jaw and a softer chin
    return [
        (HEAD_BOTTOM_Z, 0.04 * jaw[0], 0.055 * jaw[0], -0.014),
        (1.565, 0.085 * jaw[1], 0.098 * jaw[1], -0.006),
        (1.625, 0.108 * jaw[2], 0.122 * jaw[2], -0.003),
        (1.7, 0.113, 0.13, 0.002),
        (1.775, 0.098, 0.114, 0.006),
        (HEAD_TOP_Z - 0.005, 0.054, 0.068, 0.006),
    ]


def head_weight(p):
    return {"Head": 1.0}


HAIRLINES = {  # z of the hairline at the front and at the back of the head; a head of another kind of hair is bare skin
    "tuft": (1.77, 1.69), "ponytail": (1.775, 1.7), "puff": (1.74, 1.66),
}


def build_head(b, s):
    faces = b.loft(spec_rings(head_rows(s)), (X, Y), head_weight, "skin", caps=(True, True))
    line = HAIRLINES.get(s["hair_kind"])
    for f in faces:
        c = f.calc_center_median()
        if line and c.z > line[1] + (line[0] - line[1]) * min(1.0, max(0.0, -c.y / 0.1 + 0.4)):
            f.material_index = SLOTS.index("hair")


def blade(b, root, direction, length, radius, bend=Vector((0, 0, 0)), sides=4):
    """A pointed lock: a tapered, curved spike that breaks the outline of a hair mass."""
    d = direction.normalized()
    u = d.cross(Z if abs(d.z) < 0.9 else X).normalized()
    v = d.cross(u).normalized()
    rings = [(root + d * (length * t) + bend * (t * t), radius * k, radius * k * 0.9) for t, k in ((0.0, 1.0), (0.5, 0.7), (1.0, 0.05))]
    b.loft(rings, (u, v), head_weight, "hair", caps=(False, True), sides=sides, phase=math.pi / 4)


TUFT_LOCKS = ((-135, 1.70), (-80, 1.75), (-25, 1.72), (30, 1.64), (85, 1.68), (140, 1.62))  # (start angle in degrees, end height)
LOCK_SWIRL = 50  # degrees a lock turns on its way down
LOCK_WIDTHS = (0.046, 0.05, 0.042, 0.02)  # half widths along a lock: wide, then a blunt point
LOCK_THICKS = (0.017, 0.02, 0.017, 0.011)
LOCK_OUT = 0.012  # how far the middle of a lock stands off the skull


def lock(b, start, end_z):
    """A wide lock of hair hugging the skull: from the crown to end_z, turning LOCK_SWIRL degrees on the way."""
    rows = head_rows()
    heights = [r[0] for r in rows]

    def at_skull(z, angle):
        point = lambda i: rows[i][1:]
        k = max(0, min(len(rows) - 2, sum(1 for h in heights[1:-1] if z > h)))
        t = min(1.0, max(0.0, (z - heights[k]) / (heights[k + 1] - heights[k])))
        rx, ry, dy = (a + (c - a) * t for a, c in zip(point(k), point(k + 1)))
        return Vector(((rx + LOCK_OUT) * math.cos(angle), dy + (ry + LOCK_OUT) * math.sin(angle), z))
    steps = len(LOCK_WIDTHS) - 1
    angles = [math.radians(start + LOCK_SWIRL * i / steps) for i in range(steps + 1)]
    zs = [HEAD_TOP_Z - 0.01 + (end_z - HEAD_TOP_Z + 0.01) * (i / steps) ** 0.85 for i in range(steps + 1)]
    points = [at_skull(z, a) for z, a in zip(zs, angles)]

    def frame(i):
        along = (points[min(i + 1, steps)] - points[max(i - 1, 0)]).normalized()
        across = Vector((-math.sin(angles[i]), math.cos(angles[i]), 0.0))
        return across, along.cross(across).normalized()
    b.loft(list(zip(points, LOCK_WIDTHS, LOCK_THICKS)), frame, head_weight, "hair", caps=(False, True), sides=6)


def blob(b, centre, radii, sides=6):
    """A rounded lump (a squashed sphere): the clumps of a tuft."""
    rows = [(math.sin(a), math.cos(a)) for a in (math.radians(d) for d in (-62, -20, 20, 62))]
    rings = [(centre + Vector((0, 0, radii[2] * dz)), radii[0] * k, radii[1] * k) for dz, k in rows]
    b.loft(rings, (X, Y), head_weight, "hair", sides=sides)


def build_hair(b, s):
    kind = s["hair_kind"]
    centre = Vector((0, 0.004, 1.7))
    if kind == "tuft":
        # t3ssel8r's tuft: a few wide locks laid over the skull from the crown, all swirling the same way, ending at
        # different heights so that the edge over the brow and the nape is jagged.
        for start, end_z in TUFT_LOCKS:
            lock(b, start, end_z)
    elif kind == "puff":
        rows = [(1.665, 0.125, 0.14, 0.02), (1.72, 0.17, 0.185, 0.03), (1.8, 0.195, 0.205, 0.03), (1.89, 0.18, 0.19, 0.025), (1.96, 0.12, 0.13, 0.02), (1.995, 0.05, 0.055, 0.02)]
        b.loft(spec_rings(rows), (X, Y), head_weight, "hair", caps=(False, True))
    elif kind == "ponytail":
        tail = [(Vector((0, 0.1, 1.76)), 0.045, 0.045), (Vector((0, 0.165, 1.72)), 0.055, 0.055), (Vector((0, 0.2, 1.62)), 0.055, 0.055),
                (Vector((0, 0.2, 1.5)), 0.045, 0.045), (Vector((0, 0.185, 1.4)), 0.015, 0.015)]
        b.loft(tail, (X, Y), head_weight, "hair", caps=(True, True), sides=6)


def build_skirt(b, s):
    """A short A-line skirt: waist to above the knee, swinging with the thighs."""
    rows = [(1.03, 0.125, 0.09), (0.93, 0.152, 0.112), (0.84, 0.178, 0.132), (0.72, 0.2, 0.15)]
    b.loft(spec_rings(rows), (X, Y), crotch_weight, "bottom", caps=(True, False))


# ---------------------------------------------------------------------------------------------------------------

def build_person(name, spec, rig_path, out_dir):
    arm = import_rig(rig_path)
    fit_rig(arm, spec)
    relax_idle(arm)
    straighten("walk")
    straighten("sit")
    shape_walk(spec)
    shift_weight(spec)
    b = Builder(spec.get("slots"), slot_names(spec))
    # Modelled at skeleton size, scaled by the height at the end: the weights read z in skeleton space, so undo the scale.
    build_torso(b, spec)
    build_arms(b, spec)
    build_legs(b, spec)
    if spec["legwear"] == "skirt":
        build_skirt(b, spec)
    else:
        build_pelvis(b, spec)
    build_head(b, spec)
    build_hair(b, spec)
    for build in spec.get("extras", ()):
        build(b, spec)
    mesh_obj = b.to_object(name)
    return arm, mesh_obj


def main():
    args = bt.parse_args()
    measures = {}
    rig = os.path.join(args.out, "person.glb")
    rig = rig if os.path.exists(rig) else REPO_RIG
    for name, spec in PEOPLE.items():
        arm, obj = build_person(name, spec, rig, args.out)
        measures[name] = finish(arm, obj, name, spec, args.out)
    path = os.path.join(args.out, "people.json")
    json.dump(measures, open(path, "w"), indent=2, sort_keys=True)
    print("MEASURED", measures)


def check(obj, name, spec):
    """Fail the build on a person that would break the contract: budget, five slots, every vertex skinned."""
    tris = bt.triangle_count(obj)
    assert tris <= spec.get("max_triangles", MAX_TRIANGLES), f"{name}: {tris} triangles"
    used = {p.material_index for p in obj.data.polygons}
    assert used == set(range(len(slot_names(spec)))), f"{name}: material slots used {sorted(used)}"
    for v in obj.data.vertices:
        assert 1 <= len(v.groups) <= MAX_INFLUENCES, f"{name}: vertex {v.index} has {len(v.groups)} bone weights"


def pose_at(arm, clip, frame):
    arm.animation_data.action = bpy.data.actions[clip]
    if getattr(arm.animation_data.action, "slots", None):
        arm.animation_data.action_slot = arm.animation_data.action.slots[0]
    bpy.context.scene.frame_set(frame)


def measure(arm, obj, spec):
    """What a game needs to place the person: the seat contact height, the pelvis offset when seated, the walking speed."""
    fps = bpy.context.scene.render.fps
    groups = {g.index: g.name for g in obj.vertex_groups}
    seat_bones = ("pelvis", "thigh_", "spine_01")

    def seated_contact():
        graph = bpy.context.evaluated_depsgraph_get()
        mesh = obj.evaluated_get(graph).to_mesh()
        low = min(mesh.vertices[v.index].co.z for v in obj.data.vertices
                  if v.groups and groups[max(v.groups, key=lambda g: g.weight).group].startswith(seat_bones))
        obj.evaluated_get(graph).to_mesh_clear()
        return low
    pose_at(arm, "sit", 0)
    seat_height, hip_y = seated_contact(), arm.pose.bones["pelvis"].head.y
    # Walking speed: how fast the planted foot slides back across one clip, from the frames where it is on the floor.
    walk = bpy.data.actions["walk"]
    first, last = (int(x) for x in walk.frame_range)
    track = []
    for frame in range(first, last + 1):
        pose_at(arm, "walk", frame)
        head = arm.pose.bones[spec.get("plant_bone", "foot_l")].head
        track.append((head.y, head.z))
    floor = min(z for _, z in track) + 0.015
    steps = [(b[0] - a[0]) for a, b in zip(track, track[1:]) if a[1] < floor and b[1] < floor]
    speed = sum(steps) / len(steps) * fps
    arm.animation_data.action = None
    return {"seatHeight": round(seat_height, 3), "seatForward": round(hip_y + SIT_FORWARD, 3), "walkSpeed": round(speed, 3),
            "height": round(max(v.co.z for v in obj.data.vertices), 3)}


def finish(arm, obj, name, spec, out_dir):
    s = spec["height"]
    for v in obj.data.vertices:
        v.co *= s
    for slot in slot_names(spec):
        obj.data.materials.append(bt.material(f"{spec.get('material_names', {}).get(slot, slot)}_{name}", spec[slot]))
    obj.parent = arm
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    obj.matrix_parent_inverse = arm.matrix_world.inverted()
    arm.animation_data_create()
    arm.animation_data.action = None
    bt.shade(obj, smooth=True)
    check(obj, name, spec)
    measured = measure(arm, obj, spec)
    pose_arms(arm, spec, measured["seatHeight"])
    sockets, cues = spec["own_clip"](arm, spec) if "own_clip" in spec else ([], {})
    bt.export_glb([arm, obj, *sockets], out_dir, f"person_{name}", animations=True)
    return measured | cues


if __name__ == "__main__":
    main()
