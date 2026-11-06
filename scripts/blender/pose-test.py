"""Generated humanoid round trip: animated Unity FBX -> deltas -> fresh Mixamo GLB."""
import sys, tempfile, json, math
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'motion'))
from poses import *
from common import bone_map
with tempfile.TemporaryDirectory(prefix='carvingen-pose-') as tmp:
    out = Path(tmp); reset()
    bpy.ops.object.armature_add(); arm = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT'); arm.data.edit_bones.remove(arm.data.edit_bones[0])
    specs = [('Hips', (0,0,.9), (0,0,1.05), None), ('Spine',(0,0,1.05),(0,0,1.25),'Hips'), ('Spine1',(0,0,1.25),(0,0,1.4),'Spine'), ('Spine2',(0,0,1.4),(0,0,1.5),'Spine1'), ('Neck',(0,0,1.5),(0,0,1.6),'Spine2'), ('Head',(0,0,1.6),(0,0,1.8),'Neck')]
    for side, sign in [('Left',1),('Right',-1)]:
        specs += [(side+'Shoulder',(0,0,1.45),(.18*sign,0,1.45),'Spine2'), (side+'Arm',(.18*sign,0,1.45),(.45*sign,0,1.45),side+'Shoulder'), (side+'ForeArm',(.45*sign,0,1.45),(.7*sign,0,1.45),side+'Arm'), (side+'Hand',(.7*sign,0,1.45),(.8*sign,0,1.45),side+'ForeArm'), (side+'UpLeg',(.12*sign,0,.9),(.12*sign,0,.5),'Hips'), (side+'Leg',(.12*sign,0,.5),(.12*sign,0,.12),side+'UpLeg'), (side+'Foot',(.12*sign,0,.12),(.12*sign,-.15,.06),side+'Leg'), (side+'ToeBase',(.12*sign,-.15,.06),(.12*sign,-.23,.06),side+'Foot')]
    for name, head, tail, parent in specs:
        b = arm.data.edit_bones.new('mixamorig:'+name); b.head=head; b.tail=tail
        b.roll = .3 if 'Arm' in name else -.2
        if parent: b.parent = arm.data.edit_bones['mixamorig:'+parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    meshes=[]
    for name, head, tail, _ in specs:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=.055, location=Vector(head).lerp(Vector(tail), .5))
        m=bpy.context.object; select([m],m); bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
        g=m.vertex_groups.new(name='mixamorig:'+name);g.add(list(range(len(m.data.vertices))),1,'REPLACE')
        m.parent=arm;mod=m.modifiers.new('Skin','ARMATURE');mod.object=arm;meshes.append(m)
    select([arm,*meshes],arm)
    bpy.ops.export_scene.gltf(filepath=str(out/'rig.glb'),export_format='GLB',use_selection=True,export_animations=False)
    for b in arm.data.bones: b.name=bone_map()[canonical(b.name)]['unity']
    sc=bpy.context.scene;sc.frame_start=1;sc.frame_end=12
    for f in [1,6,12]:
        for i,b in enumerate(arm.pose.bones):
            b.rotation_mode='XYZ'; b.rotation_euler=(.13*math.sin(i+f),.08*math.cos(i+f),.1*math.sin(f))
            b.keyframe_insert('rotation_euler',frame=f)
        root=arm.pose.bones['Hips'];root.location=(.03*f,0,.02);root.keyframe_insert('location',frame=f)
    select([arm,*meshes],arm)
    bpy.ops.export_scene.fbx(filepath=str(out/'clip.fbx'),use_selection=True,add_leaf_bones=False,bake_anim=True,bake_anim_use_all_actions=True,axis_forward='-Z',axis_up='Y')
    reset(); original=import_model(str(out/'clip.fbx')); original_arm=next(o for o in original if o.type=='ARMATURE')
    bpy.context.scene.frame_set(6); original_joints=joints(original_arm)
    source,_,_,_=prepare(str(out/'clip.fbx'),1.8,6)
    # Verify extraction against the actual animated file, not only the reconstructed pose.
    source_scale=source.scale.x
    recovered=joints(source)
    for k,v in original_joints.items():
        expected_offset=(Vector(v)-Vector(original_joints['Hips']))*source_scale
        actual_offset=Vector(recovered[k])-Vector(recovered['Hips'])
        assert (expected_offset-actual_offset).length < .01, k
    ground(source); data=extract_pose(source); (out/'pose.json').write_text(json.dumps(data))
    target,_,_,_=prepare(str(out/'rig.glb'),1.8)
    apply_pose(target,json.loads((out/'pose.json').read_text()))
    actual=joints(target);expected=data['joints'];offset=Vector(actual['Hips'])-Vector(expected['Hips'])
    errors={k:(Vector(actual[k])-Vector(v)-offset).length for k,v in expected.items()}
    maximum=max(errors.values());print('ROUND_TRIP_MAX_METRES',maximum,flush=True)
    assert len(actual)==len(expected)==22
    assert maximum < .01, errors
    # Mirror: the left arm becomes the right arm reflected across the middle plane.
    apply_pose(target, mirror_arms(extract_pose(target), 'left-from-right'))
    # The torso is not mirrored, so compare each arm segment's direction and length, not shoulder positions.
    mirrored = joints(target)
    for a, b in [('Arm', 'ForeArm'), ('ForeArm', 'Hand')]:
        right = Vector(mirrored['Right' + b]) - Vector(mirrored['Right' + a]); left = Vector(mirrored['Left' + b]) - Vector(mirrored['Left' + a])
        assert (left - Vector((-right.x, right.y, right.z))).length < .01, (a, left, right)
    print('MIRROR_OK', flush=True)
