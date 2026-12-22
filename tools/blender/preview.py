"""Render one small isometric preview PNG per .glb with Cycles on the CPU (no GPU or EGL needed).

blender -b --factory-startup --python tools/blender/preview.py -- --out <png dir> --glb a.glb b.glb@sit:1 ...
`file.glb@clip:frame` poses an animated file on that frame of that clip; the PNG is named <file>_<clip>.png.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

SIZE_PX = 384
SAMPLES = 24
VIEW_DIR = Vector((1, -1, 1)).normalized()  # from the front-right, 35 degrees above the floor
MARGIN = 1.15


def parse():
    argv = sys.argv[sys.argv.index("--") + 1:]
    out = argv[argv.index("--out") + 1]
    glbs = argv[argv.index("--glb") + 1:]
    return out, glbs


def base_color_to_viewport():
    for mat in bpy.data.materials:
        if mat.use_nodes and "Principled BSDF" in mat.node_tree.nodes:
            mat.diffuse_color = mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value


def view_axes():
    """Camera right and up vectors for VIEW_DIR (world up is +Z)."""
    right = Vector((0, 0, 1)).cross(VIEW_DIR).normalized()
    return right, VIEW_DIR.cross(right).normalized()


def framing():
    """Centre of the posed meshes in world space and the side of the square that holds them all on screen."""
    right, up = view_axes()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    pts = []
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH":
            ev = obj.evaluated_get(depsgraph)
            mesh = ev.to_mesh()
            pts += [ev.matrix_world @ v.co for v in mesh.vertices]
            ev.to_mesh_clear()
    xs = [p.dot(right) for p in pts]
    ys = [p.dot(up) for p in pts]
    mid_x, mid_y = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    side = max(max(xs) - min(xs), max(ys) - min(ys)) * MARGIN
    depth = sum(p.dot(VIEW_DIR) for p in pts) / len(pts)
    return right * mid_x + up * mid_y + VIEW_DIR * depth, side


def pose(clip, frame):
    for obj in bpy.context.scene.objects:
        if obj.type == "ARMATURE":
            obj.animation_data.action = bpy.data.actions[clip]
    bpy.context.scene.frame_set(frame)


def render(spec, out_dir):
    glb, _, pose_spec = spec.partition("@")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb)
    stem = os.path.splitext(os.path.basename(glb))[0]
    if pose_spec:
        clip, _, frame = pose_spec.partition(":")
        pose(clip, int(frame or 1))
        stem += "_" + clip
    base_color_to_viewport()
    center, side = framing()
    cam_data = bpy.data.cameras.new("cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = side
    cam_data.clip_end = 100
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    cam.location = center + VIEW_DIR * 20
    cam.rotation_euler = (-VIEW_DIR).to_track_quat("-Z", "Y").to_euler()
    scene = bpy.context.scene
    scene.camera = cam
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = False
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    scene.render.resolution_x = scene.render.resolution_y = SIZE_PX
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.8, 0.85, 0.95, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.5
    scene.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 2.2
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(-35))
    scene.collection.objects.link(sun)
    scene.render.filepath = os.path.join(out_dir, stem + ".png")
    bpy.ops.render.render(write_still=True)
    print("PREVIEW", scene.render.filepath)


if __name__ == "__main__":
    out_dir, glbs = parse()
    os.makedirs(out_dir, exist_ok=True)
    for spec in glbs:
        render(spec, out_dir)
