"""Resolve and JIT the release DLL against every required stable Jellyfin ABI."""
from pathlib import Path
import hashlib, json, os, subprocess, sys, xml.etree.ElementTree as ET
from release_counts import required_binding_servers
from flat_package import plugin_file_data

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / '.test-results'
OUT.mkdir(exist_ok=True)
DLL = ROOT / 'plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll'
PROJECT = ROOT / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
target = DLL
if len(sys.argv) > 1:
    archive = Path(sys.argv[1]).resolve()
    archive_at_launch=hashlib.sha256(archive.read_bytes()).hexdigest()
    directory = OUT / 'bind-packaged'
    directory.mkdir(exist_ok=True)
    _, dll_bytes, meta_bytes = plugin_file_data(archive)
    meta = json.loads(meta_bytes)
    assert meta['version'] == ET.parse(PROJECT).findtext('.//Version'), 'Packaged metadata version differs from the project'
    target = directory / DLL.name
    target.write_bytes(dll_bytes)
    assert target.read_bytes() == DLL.read_bytes(), 'Packaged DLL differs from tested Release DLL'
inputs = [Path(__file__), DLL, PROJECT, ROOT/'tools/flat_package.py', ROOT/'tools/release_counts.py', ROOT/'tools/rig/runtime-registry.json'] + [p for p in (ROOT / 'plugin/bindtest').rglob('*') if p.is_file() and not {'bin', 'obj'} & set(p.parts)]
hashes = {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs}
results = {};tests=[]
for minor in required_binding_servers():
    version = minor + '.0'
    project = ROOT / 'plugin/bindtest' / ('bind-' + version) / 'Bind.csproj'
    command = ['dotnet', 'run', '--project', str(project), '-c', 'Release', '--', str(target), str(OUT / 'bindings'), version + '.0']
    result = subprocess.run(command, cwd=ROOT, text=True, encoding='utf-8', stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    (OUT / ('binding-' + version + '.log')).write_text(result.stdout, encoding='utf-8')
    results[version] = result.returncode == 0 and 'TOTAL FAILURES: 0' in result.stdout
    log=OUT/('binding-'+version+'.log')
    tests.append({'name':'VF-0019 resolve and JIT actual release DLL against Jellyfin '+version,'passed':results[version],'behaviours':['VF-0019'],'artifact':{'path':log.relative_to(ROOT).as_posix(),'sha256':hashlib.sha256(log.read_bytes()).hexdigest()},'assemblySha256':hashlib.sha256(target.read_bytes()).hexdigest()})
    print(version + ': ' + ('PASS' if results[version] else 'FAIL'))
    if not results[version]:
        print('\n'.join(result.stdout.splitlines()[-25:]))
changed=[relative for relative,expected in hashes.items() if hashlib.sha256((ROOT/relative).read_bytes()).hexdigest()!=expected]
if len(sys.argv)>1 and hashlib.sha256(archive.read_bytes()).hexdigest()!=archive_at_launch:changed.append('exact candidate archive changed during ABI execution')
passed=bool(results) and all(results.values()) and not changed
(OUT / 'binding-verification.json').write_text(json.dumps({'passed': passed,'tests':tests,'changedInputs':changed, 'versions': results, 'assemblySha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'packaged': len(sys.argv) > 1, 'zipSha256': hashlib.sha256(archive.read_bytes()).hexdigest() if len(sys.argv)>1 else None, 'hashes': hashes}, indent=2) + '\n', encoding='utf-8')
if len(sys.argv) > 1 and passed:
    archive = Path(sys.argv[1]).resolve()
    proof = {
        'version': meta['version'],
        'zipSha256': hashlib.sha256(archive.read_bytes()).hexdigest(),
        'dllSha256': hashlib.sha256(target.read_bytes()).hexdigest(),
    }
    (OUT / 'release-package-verification.json').write_text(json.dumps(proof, indent=2) + '\n', encoding='utf-8')
sys.exit(0 if passed else 1)
