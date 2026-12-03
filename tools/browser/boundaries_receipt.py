"""Bind an executed browser supplement to the current build."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
from release_evidence import capture_inputs, validate_hashes, write_receipt

engine = sys.argv[1]
if engine not in {'chromium', 'firefox', 'webkit'}:
    raise SystemExit('unknown browser engine')
suite = sys.argv[2] if len(sys.argv) > 2 else 'boundaries'
if suite not in {'boundaries', 'geometry', 'environments', 'appearance'}:
    raise SystemExit('unknown browser suite')
path = ROOT / f'.test-results/browser-{suite}-{engine}.json'
data = json.loads(path.read_text(encoding='utf-8'))
if not isinstance(data, dict) or data.get('engine') != engine or not isinstance(data.get('tests'), list):
    raise SystemExit('invalid browser execution report')
errors = validate_hashes(data, ROOT, path.name)
if errors:
    raise SystemExit('\n'.join(errors))
data['hashes'].update(capture_inputs([Path(__file__), ROOT / 'tools/release_evidence.py'], ROOT))
write_receipt(path, data)
