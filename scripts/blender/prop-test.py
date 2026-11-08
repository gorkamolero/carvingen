"""Generated prop: an upright slab with a keel near one end, saved as GLB, then laid flat by add_prop."""
import sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'motion'))
from props import *
with tempfile.TemporaryDirectory(prefix='carvingen-prop-') as tmp:
    reset()
    # Upright: long along Z, thin along Y, the keel sticking out toward +Y near the low (Z) end.
    bpy.ops.mesh.primitive_cube_add(size=1); slab = bpy.context.object; slab.scale = (.5, .06, 2)
    bpy.ops.mesh.primitive_cube_add(size=1); keel = bpy.context.object; keel.scale = (.02, .15, .2); keel.location = (0, .1, -.75)
    select([slab, keel], slab); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.ops.object.join()
    path = str(Path(tmp) / 'prop.glb'); bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True)
    reset()
    placed = add_prop(path, length=1.6, deck=.3, nose_ahead=.4)
    prop = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.name != 'prop-support']
    a = np.concatenate([vertices([o]) for o in prop])
    keel_points = a[a[:, 2] < a[:, 2].min() + .05]
    print('PROP', placed, 'keel y', round(float(keel_points[:, 1].mean()), 3), flush=True)
    assert abs((a[:, 1].max() - a[:, 1].min()) - 1.6) < 1e-3, 'length'
    assert abs(a[:, 1].min() + .4) < 1e-3, 'nose 0.4 m ahead of the hips'
    assert keel_points[:, 1].mean() > .4, 'keel toward the tail (+Y)'
    assert abs(placed['deck'] - .3) < 1e-6 and abs(a[:, 2].max() - .3) < 1e-3, 'deck height'
    assert bpy.data.objects.get('prop-support'), 'support block'
    # A lying body whose feet hang past the tail and below the deck: it must rest on the deck by the skin over
    # the prop (the belly), not be held up by the feet.
    bpy.ops.object.armature_add(location=(0, 0, 1)); arm = bpy.context.object; arm.data.bones[0].name = 'Hips'
    bpy.ops.mesh.primitive_cube_add(size=1); body = bpy.context.object; body.scale = (.3, 1, .2); body.location = (0, .2, 1)
    bpy.ops.mesh.primitive_cube_add(size=1); feet = bpy.context.object; feet.scale = (.2, .1, .3); feet.location = (0, 1.35, .8)
    select([body, feet], body); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.ops.object.join()
    group = body.vertex_groups.new(name='Hips'); group.add(range(len(body.data.vertices)), 1, 'REPLACE')
    body.modifiers.new('rig', 'ARMATURE').object = arm
    body.parent = arm; body.matrix_parent_inverse = arm.matrix_world.inverted()
    rest_on(arm, placed)
    skin_z = vertices([body])
    over = skin_z[(skin_z[:, 1] >= placed['nose']) & (skin_z[:, 1] <= placed['tail'])]
    print('REST lowest over the prop', round(float(over[:, 2].min()), 4), 'feet', round(float(skin_z[:, 2].min()), 4), flush=True)
    assert abs(over[:, 2].min() - .3) < 1e-3, 'the belly rests on the deck'
    assert skin_z[:, 2].min() < .3, 'the feet past the tail hang below the deck'
