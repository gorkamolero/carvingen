"""Portable world rotation deltas. Quaternion order is w,x,y,z; distances are metres."""
from scene import *

FORMAT = 'carvingen-pose'
VERSION = 1

def joints(arm):
    return {canonical(b.name): list(arm.matrix_world @ b.head) for b in arm.pose.bones}

def extract_pose(arm, height=1.8):
    bpy.context.view_layer.update()
    world = arm.matrix_world
    root = next(b for b in arm.pose.bones if canonical(b.name) == 'Hips')
    return {'format': FORMAT, 'version': VERSION, 'heightMeters': height,
            'rotations': {canonical(b.name): list(((world @ b.matrix).to_quaternion() @ (world @ b.bone.matrix_local).to_quaternion().inverted()).normalized()) for b in arm.pose.bones},
            'hipsOffset': list((world @ root.head) - (world @ root.bone.head_local)),
            'joints': joints(arm)}

def ground(arm):
    bpy.context.view_layer.update()
    root = next(b for b in arm.pose.bones if canonical(b.name) == 'Hips')
    hip = arm.matrix_world @ root.head
    arm.location += Vector((-hip.x, -hip.y, -float(vertices(skin(arm))[:, 2].min())))
    bpy.context.view_layer.update()

def apply_pose(arm, data, place=True):
    if data.get('format') != FORMAT or data.get('version') != VERSION:
        raise ValueError('Unsupported pose format/version')
    arm.animation_data_clear()
    for b in arm.pose.bones: b.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    world = arm.matrix_world.copy()
    def visit(b):
        key = canonical(b.name)
        if key not in data['rotations']: raise ValueError('Pose is missing bone ' + key)
        desired = Quaternion(data['rotations'][key]) @ (world @ b.bone.matrix_local).to_quaternion()
        # Preserve the hierarchy-derived head position, changing only world rotation.
        matrix = b.matrix.copy()
        local = world.to_quaternion().inverted() @ desired
        matrix = local.to_matrix().to_4x4(); matrix.translation = b.matrix.translation
        b.matrix = matrix
        bpy.context.view_layer.update()
        for child in b.children: visit(child)
    for b in arm.pose.bones:
        if b.parent is None: visit(b)
    root = next(b for b in arm.pose.bones if canonical(b.name) == 'Hips')
    matrix = root.matrix.copy()
    matrix.translation = root.bone.head_local + world.to_3x3().inverted() @ Vector(data['hipsOffset'])
    root.matrix = matrix
    bpy.context.view_layer.update()
    if place: ground(arm)

def prepare(path, height=1.8, frame=None, texture=None):
    reset()
    for action in list(bpy.data.actions): bpy.data.actions.remove(action)
    objects = import_model(path)
    arms = [o for o in objects if o.type == 'ARMATURE']
    if len(arms) != 1: raise ValueError('Expected one humanoid armature')
    arm = arms[0]; meshes = skin(arm)
    if not meshes: raise ValueError('Rig contains no skinned mesh')
    for o in list(bpy.context.scene.objects):
        if o.type == 'MESH' and o not in meshes: bpy.data.objects.remove(o, do_unlink=True)
    for image in bpy.data.images:
        if image.source == 'FILE' and not image.packed_file and not Path(bpy.path.abspath(image.filepath)).is_file():
            if not texture: raise ValueError('Missing embedded texture: supply texture')
            image.filepath = texture; image.reload(); image.pack()
    # Capture before removing animation or baking object transforms (FBX rest axes differ).
    captured = None
    if frame is not None:
        action = arm.animation_data.action if arm.animation_data else None
        if not action: raise ValueError('Clip has no animation')
        first, last = [int(round(v)) for v in action.frame_range]
        f = first if frame == 'first' else last if frame == 'last' else int(frame)
        if not first <= f <= last: raise ValueError('Frame outside clip range')
        bpy.context.scene.frame_set(f)
        captured = extract_pose(arm, height)
    arm.animation_data_clear()
    for b in arm.pose.bones: b.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    for o in [*meshes, arm]:
        mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = Matrix.Identity(4); o.data.transform(mw)
    for o in meshes: o.parent = arm; o.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    a = vertices(meshes); native = float(np.ptp(a[:, 2]))
    if native <= 0: raise ValueError('Rig skin has no height')
    scale = height / native
    lookup = {canonical(b.name): b for b in arm.data.bones}
    if 'Hips' not in lookup: raise ValueError('Rig has no canonical Hips')
    offset = Vector((-lookup['Hips'].head_local.x, -lookup['Hips'].head_local.y, -float(a[:, 2].min())))
    for o in [arm, *meshes]: o.data.transform(Matrix.Translation(offset))
    arm.scale = (scale,) * 3
    bpy.context.view_layer.update()
    if captured:
        captured['hipsOffset'] = [v * scale for v in captured['hipsOffset']]
        apply_pose(arm, captured, place=False)
    return arm, meshes, native, scale

def still(out):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'; sc.render.film_transparent = False
    sc.display.shading.light = 'STUDIO'; sc.display.shading.color_type = 'TEXTURE'
    sc.display.shading.background_type = 'VIEWPORT'; sc.display.shading.background_color = (.94, .92, .84)
    sc.render.resolution_x = sc.render.resolution_y = 512
    arm = next(o for o in sc.objects if o.type == 'ARMATURE')
    a = vertices(skin(arm)); low, high = a.min(axis=0), a.max(axis=0)
    centre = Vector((low + high) / 2); size = max(float(np.linalg.norm(high-low)), .5)
    camera('still', centre + Vector((.55, -.8, .45)).normalized() * size * 3, centre, size * .9)
    path = out / 'still.png'; sc.render.filepath = str(path); bpy.ops.render.render(write_still=True)
    return str(path)

ARM_CHAIN = ('Shoulder', 'Arm', 'ForeArm', 'Hand')

def mirror_arms(data, mirror):
    """Copy one arm onto the other, mirrored across the body's middle plane (X = 0): 'left-from-right' or
    'right-from-left'. Rotations are world deltas, so the mirror of q = (w, x, y, z) is (w, x, -y, -z)."""
    if mirror in (None, '', 'none'): return data
    source, target = ('Right', 'Left') if mirror == 'left-from-right' else ('Left', 'Right')
    rotations = dict(data['rotations'])
    for key, q in data['rotations'].items():
        if not key.startswith(source) or not key[len(source):].startswith(ARM_CHAIN): continue
        other = target + key[len(source):]
        if other in rotations: rotations[other] = [q[0], q[1], -q[2], -q[3]]
    return {**data, 'rotations': rotations}
