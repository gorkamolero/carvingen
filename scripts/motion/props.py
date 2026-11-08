"""A prop the character lies or stands on, rendered under the rig in the studio. Metres, Z up, the character
faces -Y. The prop is laid flat (thinnest axis up), its long axis along Y with the nose toward -Y, and its top
surface (the deck) set at a chosen height on a grey support block, so hands can reach down past its sides."""
from scene import *

ARM_BONES = ('Shoulder', 'Arm', 'ForeArm', 'Hand')

def _bounds(objects):
    a = np.concatenate([vertices([o]) for o in objects])
    return a, a.min(axis=0), a.max(axis=0)

def orient(objects, flip=False, reverse=False):
    """Lay the prop flat. Up is the thinnest extent; a keel or fin (the side reaching furthest from the middle
    plane) points down, and the nose is the end farther from that keel. flip and reverse override both choices."""
    a, low, high = _bounds(objects)
    size = high - low; order = np.argsort(size)
    up, long = int(order[0]), int(order[2]); side = 3 - up - long
    mid = np.median(a[:, up])
    keel_down = (mid - a[:, up].min()) > (a[:, up].max() - mid)
    keel = a[a[:, up] < mid - .5 * (mid - a[:, up].min())] if keel_down else a[a[:, up] > mid + .5 * (a[:, up].max() - mid)]
    keel_end_high = keel[:, long].mean() > (low[long] + high[long]) / 2
    up_sign = (1 if keel_down else -1) * (-1 if flip else 1)
    # Nose toward -Y: the nose is the end away from the keel.
    nose_sign = (1 if keel_end_high else -1) * (-1 if reverse else 1)   # +1: the nose is at the low end of the long axis
    basis = Matrix.Identity(3)
    rows = [None, None, None]
    rows[2] = [up_sign if i == up else 0 for i in range(3)]               # new Z
    rows[1] = [nose_sign if i == long else 0 for i in range(3)]           # new Y: low end (nose) goes to -Y
    z, y = Vector(rows[2]), Vector(rows[1]); x = y.cross(z)
    basis = Matrix((x, y, z))
    for o in objects: o.data.transform(basis.to_4x4() @ o.matrix_world); o.matrix_world = Matrix.Identity(4)
    bpy.context.view_layer.update()

def add_prop(path, length=1.6, deck=.3, nose_ahead=None, flip=False, reverse=False, support=True):
    before = set(bpy.data.objects); import_model(path)
    objects = [o for o in set(bpy.data.objects) - before if o.type == 'MESH']
    for o in set(bpy.data.objects) - before:
        if o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
    if not objects: raise ValueError('The prop file has no mesh')
    for o in objects: o.parent = None
    orient(objects, flip, reverse)
    a, low, high = _bounds(objects)
    s = length / float(high[1] - low[1])
    for o in objects: o.data.transform(Matrix.Scale(s, 4))
    bpy.context.view_layer.update()
    a, low, high = _bounds(objects)
    # The deck is the top surface over the middle of the prop, not the highest point of its curve.
    middle = a[np.abs(a[:, 1] - (low[1] + high[1]) / 2) < .1 * (high[1] - low[1])]
    deck_top = float(middle[:, 2].max()) if len(middle) else float(high[2])
    ahead = length / 2 if nose_ahead is None else nose_ahead
    shift = Vector((-(low[0] + high[0]) / 2, -ahead - low[1], deck - deck_top))
    for o in objects: o.data.transform(Matrix.Translation(shift))
    bpy.context.view_layer.update()
    a, low, high = _bounds(objects)
    width = float(high[0] - low[0])
    if support and deck > .02:
        # A grey block from the floor to the underside of the deck, narrower than the prop, so the sides stay open.
        middle = a[np.abs(a[:, 1] - (low[1] + high[1]) / 2) < .1 * length]
        bottom = float(np.percentile(middle[:, 2], 5)) if len(middle) else deck - .05
        bpy.ops.mesh.primitive_cube_add(size=1)
        block = bpy.context.object; block.name = 'prop-support'
        block.scale = (width * .8, length * .7, max(bottom, .01)); block.location = (0, (low[1] + high[1]) / 2, max(bottom, .01) / 2)
        mat = bpy.data.materials.new('support'); mat.use_nodes = True
        mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.32, .33, .35, 1)
        mat.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 1
        block.data.materials.append(mat)
    return {'deck': deck, 'width': width, 'length': length, 'nose': float(low[1]), 'tail': float(high[1])}

def lowest_body(arm, footprint=None):
    """Lowest skin that is not arm or hand: what rests on a deck while the hands may hang past its sides.
    With a footprint (the placed prop), only skin over the prop counts, so feet hanging past the tail do not
    hold the body up off the deck."""
    dg = bpy.context.evaluated_depsgraph_get(); lowest = float('inf')
    for o in skin(arm):
        arm_groups = {g.index for g in o.vertex_groups if canonical(g.name).replace('Left', '').replace('Right', '').startswith(ARM_BONES)}
        held = [v.index for v in o.data.vertices if sum(g.weight for g in v.groups if g.group in arm_groups) < .5]
        ev = o.evaluated_get(dg); m = ev.to_mesh()
        co = np.empty(len(m.vertices) * 3); m.vertices.foreach_get('co', co); co = co.reshape(-1, 3)[held]
        world = np.c_[co, np.ones(len(co))] @ np.array(ev.matrix_world).T
        if footprint:
            half = footprint['width'] / 2
            world = world[(np.abs(world[:, 0]) <= half) & (world[:, 1] >= footprint['nose']) & (world[:, 1] <= footprint['tail'])]
        if len(world): lowest = min(lowest, float(world[:, 2].min()))
        ev.to_mesh_clear()
    return lowest

def rest_on(arm, placed):
    """Lower or raise the character so its body touches the deck of the placed prop (add_prop's result)."""
    bpy.context.view_layer.update()
    lowest = lowest_body(arm, placed)
    if lowest == float('inf'): raise ValueError('No part of the body is over the prop: move the prop under the character')
    arm.location.z += placed['deck'] - lowest
    bpy.context.view_layer.update()
