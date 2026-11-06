"""Make a portable pose and local renders from a preset, a clip frame, or another posture, optionally with one arm
mirrored onto the other."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'motion'))
from poses import *
p = args(); out = Path(p['output']); out.mkdir(parents=True, exist_ok=True)
source = p.get('source')
arm, meshes, native, scale = prepare(p['input'], p.get('heightMeters', 1.8),
    None if source in ('preset', 'posture') else p.get('frame', 'first'), p.get('texture'))
if source == 'preset': pose(arm, p.get('preset', 'standing'))
elif source == 'posture': apply_pose(arm, json.loads(Path(p['pose']).read_text()))
else: ground(arm)
if p.get('mirror', 'none') != 'none': apply_pose(arm, mirror_arms(extract_pose(arm, p.get('heightMeters', 1.8)), p['mirror']))
path = out / 'pose.json'; path.write_text(json.dumps(extract_pose(arm, p.get('heightMeters', 1.8)), indent=2))
files = [{'name': 'pose', 'kind': 'json', 'path': str(path)}]
if not p.get('noRender'):
    studio(); views = render_views(out)
    files += [{'name': 'render', 'kind': 'image', 'path': views['reference']}, {'name': 'still', 'kind': 'image', 'path': still(out)}]
result(out, files)
