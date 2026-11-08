"""Turn one delivered clip (FBX or GLB, mesh + armature + one action) into a viewer GLB named after the
move, plus stills of its first and last frame. Args JSON: input, name, output, and optionally texture: a
base-colour PNG for clips whose FBX references a texture it does not embed."""
import bpy, math, sys, re
from pathlib import Path
from mathutils import Vector
sys.path.append(str(Path(__file__).parent))
from common import args, progress, reset, import_model, select, result

a = args()
out = Path(a['output']); out.mkdir(parents=True, exist_ok=True)
reset()
for action in list(bpy.data.actions): bpy.data.actions.remove(action)
progress(10, 'importing clip')
objects = import_model(a['input'])
armature = next((o for o in objects if o.type == 'ARMATURE'), None)
meshes = [o for o in objects if o.type == 'MESH']
if not armature or not meshes: raise SystemExit('The clip needs a mesh and an armature.')
action = armature.animation_data.action if armature.animation_data else None
if not action: raise SystemExit('The clip has no animation.')
for other in list(bpy.data.actions):
    if other != action: bpy.data.actions.remove(other)
action.name = a['name']
missing = [image for image in bpy.data.images if image.source == 'FILE' and not image.packed_file and not Path(bpy.path.abspath(image.filepath)).is_file()]
if missing and a.get('texture'):
    for image in missing:
        image.filepath = a['texture']; image.reload(); image.pack()
elif missing: raise SystemExit('The clip references a texture it does not embed: pass texture.')
first, last = (int(round(v)) for v in action.frame_range)
scene = bpy.context.scene
scene.frame_start, scene.frame_end = first, last
fps = scene.render.fps / scene.render.fps_base

progress(40, 'exporting GLB')
select(objects, armature)
glb = out / ((re.sub(r'[^a-zA-Z0-9 _-]', '_', a['name']).strip() or 'move') + '.glb')
bpy.ops.export_scene.gltf(filepath=str(glb), export_format='GLB', use_selection=True,
    export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True)

def bounds():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for mesh in meshes:
        evaluated = mesh.evaluated_get(depsgraph)
        data = evaluated.to_mesh()
        points += [evaluated.matrix_world @ v.co for v in list(data.vertices)[::7]]
        evaluated.to_mesh_clear()
    low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return low, high

scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'STUDIO'
scene.display.shading.color_type = 'TEXTURE'
scene.display.shading.show_shadows = True
scene.render.resolution_x = scene.render.resolution_y = 512
scene.render.film_transparent = False
scene.display.shading.background_type = 'VIEWPORT'
scene.display.shading.background_color = (0.94, 0.92, 0.84)
scene.view_settings.view_transform = 'Standard'
camera_data = bpy.data.cameras.new('still'); camera_data.type = 'ORTHO'
camera = bpy.data.objects.new('still', camera_data); scene.collection.objects.link(camera); scene.camera = camera
# The same camera for both stills, framed on the union of the two poses, so a join reads as one pose.
boxes = []
for frame in (first, last):
    scene.frame_set(frame); boxes.append(bounds())
low = Vector(tuple(min(b[0][i] for b in boxes) for i in range(3)))
high = Vector(tuple(max(b[1][i] for b in boxes) for i in range(3)))
centre, size = (low + high) / 2, max((high - low).length, 0.5)
direction = Vector((math.sin(math.radians(35)), -math.cos(math.radians(35)), 0.45)).normalized()
camera.location = centre + direction * size * 3
camera.rotation_euler = (centre - camera.location).to_track_quat('-Z', 'Y').to_euler()
camera_data.ortho_scale = size * 0.85
camera_data.clip_end = size * 10
stills = []
for label, frame in (('first', first), ('last', last)):
    progress(70 if label == 'first' else 85, f'rendering {label} frame')
    scene.frame_set(frame)
    path = out / f'{label}.png'; scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    stills.append({'name': f'{label}-frame', 'kind': 'image', 'path': str(path)})

result(out, [{'name': 'clip-glb', 'kind': 'glb', 'path': str(glb)}, *stills],
    frameCount=last - first + 1, fps=fps, durationSeconds=(last - first + 1) / fps)
