"""Extract a clip frame or preset as a portable pose and local renders."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'motion'))
from poses import *
p = args(); out = Path(p['output']); out.mkdir(parents=True, exist_ok=True)
arm, meshes, native, scale = prepare(p['input'], p.get('heightMeters', 1.8),
    None if p.get('source') == 'preset' else p.get('frame', 'first'), p.get('texture'))
if p.get('source') == 'preset': pose(arm, p.get('preset', 'standing'))
else: ground(arm)
path = out / 'pose.json'; path.write_text(json.dumps(extract_pose(arm, p.get('heightMeters', 1.8)), indent=2))
files = [{'name': 'pose', 'kind': 'json', 'path': str(path)}]
if not p.get('noRender'):
    studio(); views = render_views(out)
    files += [{'name': 'render', 'kind': 'image', 'path': views['reference']}, {'name': 'still', 'kind': 'image', 'path': still(out)}]
result(out, files)
