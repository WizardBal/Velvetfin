"""Refuse failed, stale or version-inconsistent release evidence."""
from pathlib import Path
from html import escape
import hashlib, json, os, subprocess, sys, zipfile, xml.etree.ElementTree as ET
from release_evidence import validate_level, validate_hashes, validate_source_archive, unit_gate_snapshot, validate_current_unit_inputs
from release_counts import validate_level_counts, required_binding_servers
from backend_evidence import validate_backend_references
from release_evidence import identity, read_browser_receipt, coverage_gaps
from server_coverage import PLATFORMS, combined_tests, require_platform_inputs
from flat_package import validate_release_archive

ROOT = Path(__file__).resolve().parents[1]
REPORTS = ['unit-verification.json', 'server-verification.json', 'browser-verification.json', 'installer-verification.json', 'binding-verification.json', 'packaging-verification.json']
LEVEL_RECEIPTS = {1: 'release-level-1.json', 2: 'release-level-2.json', 3: 'release-level-3.json'}

def list_field(data, key):
    value=data.get(key,[])
    return value if isinstance(value,list) else []

def artifact_links(value, root, out):
    """Expose retained local evidence without executing strings from a log."""
    found=[]
    def visit(item):
        if isinstance(item,dict):
            for child in item.values():visit(child)
        elif isinstance(item,list):
            for child in item:visit(child)
        elif isinstance(item,str) and item.lower().endswith(('.png','.jpg','.jpeg','.json','.log','.txt','.html')):
            candidate=Path(item) if Path(item).is_absolute() else Path(root)/item
            try:
                candidate=candidate.resolve()
                if candidate.is_file() and candidate.is_relative_to(out.resolve()):found.append(candidate)
            except OSError:pass
    visit(value)
    links=[]
    for path in dict.fromkeys(found):
        relative=path.relative_to(out.resolve()).as_posix()
        href=escape(relative,quote=True)
        links.append('<a href="'+href+'">'+escape(path.name)+'</a>')
        if path.suffix.lower() in {'.png','.jpg','.jpeg'}:links.append('<a href="'+href+'"><img loading="lazy" src="'+href+'" alt="Retained screenshot '+escape(path.name,quote=True)+'"></a>')
    return '<div class="artifacts">'+' '.join(links)+'</div>' if links else ''

def signature_errors(root, public_key=None):
    key = public_key or os.environ.get('VELVETFIN_RELEASE_PUBLIC_KEY')
    if not key or not Path(key).is_file():
        return ['Level 3 signing: configure the trusted public key with --public-key or VELVETFIN_RELEASE_PUBLIC_KEY']
    receipt = Path(root) / '.test-results/release-level-3.json'
    signature = receipt.with_suffix(receipt.suffix+'.sig')
    if not signature.is_file():
        return ['Level 3 signing: detached Ed25519 signature missing']
    helper = Path(root)/'tools/sign_receipts.cjs'
    result = subprocess.run(['node', str(helper), 'verify', '--receipt', str(receipt), '--public-key', str(Path(key).resolve())],
                            cwd=root, text=True, encoding='utf-8', stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return [] if result.returncode == 0 else ['Level 3 signing: '+result.stdout.strip()]

def _release_report(root, required_level=2, write=True, archive=None, public_key=None, public=False, unit_lock_error=None):
    """Build the M10 report from actual level receipts and expose missing evidence as gaps."""
    out = Path(root) / '.test-results'
    receipts, blockers, manual_gaps, approvals, future = {}, [unit_lock_error] if unit_lock_error else [], [], [], []
    for level, name in LEVEL_RECEIPTS.items():
        path = out / name
        if not path.is_file():
            message = f'Level {level} receipt missing ({name})'
            (blockers if level <= required_level else future).append(message)
            continue
        try:
            data = json.loads(path.read_text(encoding='utf-8'))
        except (ValueError, OSError) as error:
            (blockers if level <= required_level else future).append(f'Level {level} receipt invalid: {error}')
            continue
        if not isinstance(data,dict):
            (blockers if level<=required_level else future).append(f'Level {level} receipt must be a JSON object')
            continue
        receipts[level] = data
        if level > required_level:
            continue
        blockers.extend(f'Level {level}: {error}' for error in validate_level(data, Path(root), level, archive, public=public))
        blockers.extend(f'Level {level}: {error}' for error in validate_level_counts(Path(root),data,level))
        blockers.extend(f'Level {level}: {error}' for error in validate_backend_references(
            Path(root),data,identity(Path(root),archive,include_tests=False),require_asset_budget=public and level>=3))
        for key in ['verified_behaviours', 'total_behaviours', 'environments', 'fault_conditions', 'controls_caught', 'gaps']:
            if key not in data:
                blockers.append(f'Level {level} receipt missing field: {key}')
        if not data.get('passed'):
            blockers.append(f'Level {level} receipt reports failure')
        for gap in list_field(data,'gaps'):
            blockers.append(f'Level {level}: {gap}')
        manual_gaps.extend(f'Level {level}: {gap}' for gap in list_field(data,'manual_gaps'))
        approvals.extend(f'Level {level}: {gap}' for gap in list_field(data,'approval_gaps'))
    selected = [level for level in receipts if level <= required_level]
    latest = receipts.get(max(selected), {}) if selected else {}
    if required_level>=3:
        blockers.extend(signature_errors(root, public_key))
    report = {
        'completion': {
            'verified_behaviours': latest.get('verified_behaviours'),
            'total_behaviours': latest.get('total_behaviours'),
            'environments': latest.get('environments', []),
            'fault_conditions': latest.get('fault_conditions'),
            'controls_caught': latest.get('controls_caught'),
        },
        'failures': [failure for data in receipts.values() for failure in list_field(data,'failures')],
        'performance': list_field(latest,'performance'),
        'soak_status': latest.get('soak_status') if isinstance(latest.get('soak_status'),dict) else {'status':'not_recorded','waived':False},
        'screenshot_changes': list_field(latest,'screenshot_changes'),
        'screenshot_gallery':latest.get('screenshot_gallery'),
        'automated_gaps': blockers,
        'manual_gaps': manual_gaps,
        'approval_gaps': approvals,
        'future_level_gaps': future,
        'unverified_behaviours': latest.get('unverified_behaviours', []),
        'levels': receipts,
    }
    if write:
        out.mkdir(parents=True, exist_ok=True)
        all_gaps = blockers + manual_gaps + approvals + future
        all_gaps += ['Unverified behavior: '+str(bid) for bid in report['unverified_behaviours']]
        rows = ''.join(f'<li>{escape(str(gap))}</li>' for gap in all_gaps) or '<li>None reported by the supplied receipts.</li>'
        completion = report['completion']
        inventory=Path(root)/'plugin/tests/behaviours.yaml';areas={}
        if inventory.is_file():
            for row in json.loads(inventory.read_text(encoding='utf-8')).get('behaviours',[]):
                values=areas.setdefault(row.get('area','Unknown'),[0,0]);values[1]+=1
                if row.get('id') in latest.get('executed_behaviours',[]):values[0]+=1
        area_table='<table><thead><tr><th>Area</th><th>Verified behaviors</th><th>Total</th></tr></thead><tbody>'+''.join('<tr><td>'+escape(name)+'</td><td>'+str(values[0])+'</td><td>'+str(values[1])+'</td></tr>' for name,values in sorted(areas.items()))+'</tbody></table>'
        failures=''.join('<article><h3>'+escape(str(item.get('name','Failure')) if isinstance(item,dict) else 'Failure')+'</h3>'+artifact_links(item,root,out)+'<pre>'+escape(json.dumps(item,indent=2))+'</pre></article>' for item in report['failures']) or '<p>No failures were supplied. Missing runs remain gaps below.</p>'
        screenshots=artifact_links([report['screenshot_gallery'],report['screenshot_changes']],root,out)+'<pre>'+escape(json.dumps(report['screenshot_changes'],indent=2))+'</pre>'
        blocked=bool(blockers or approvals)
        content = ('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Velvetfin release report</title>'
                   '<style>body{font:16px system-ui,sans-serif;line-height:1.5;max-width:1200px;margin:36px auto;padding:0 24px;color:#17212b}h1,h2,h3{line-height:1.2}h2{margin-top:36px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f5f7;padding:16px;border-radius:8px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:9px;border-bottom:1px solid #ddd}th{background:#eef2f6}.status{padding:16px;border-left:5px solid '+('#a51b22' if blocked else '#207340')+';background:#f5f7f8}img{display:block;max-width:min(100%,720px);height:auto;margin:16px 0;border:1px solid #ccc}.artifacts a{margin-right:16px}article{margin:24px 0}li{margin:8px 0}</style>'
                   '<h1>Velvetfin release report</h1><p class="status">'+('Delivery blocked: automated gaps or screenshot approvals remain.' if blocked else 'Required automated evidence supplied; manual items are listed below.')+'</p>'
                   '<h2>Soak status</h2><p>'+('Eight-hour soak not performed; waived for private beta 1.2.0.20.' if report['soak_status'].get('status')=='not_performed' and report['soak_status'].get('waived') is True else 'Public release requires validated eight-hour soak evidence; see the lane results.')+'</p><pre>'+escape(json.dumps(report['soak_status'],indent=2))+'</pre>'
                   '<h2>Completion measure</h2><pre>'+escape(json.dumps(completion,indent=2))+'</pre>'+area_table+
                   '<h2>Failures and retained evidence</h2>'+failures+'<h2>Performance</h2><pre>'+escape(json.dumps(report['performance'],indent=2))+'</pre>'
                   '<h2>Screenshot changes awaiting review</h2>'+screenshots+'<p>Approval requires a person to review the actual images. This report never approves a screenshot automatically.</p>'
                   '<h2>Gaps</h2><ul>'+rows+'</ul><p><a href="release-report.json">Complete machine-readable evidence and lane details</a></p></html>')
        (out / 'release-report.html').write_text(content, encoding='utf-8', newline='\n')
        (out / 'release-report.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    return report

def verify_server_platforms(root, server):
    bindings = server.get('platformCoverage')
    if not isinstance(bindings, dict) or set(bindings) != set(PLATFORMS):
        raise ValueError('Both Windows and Linux coverage reports are required')
    paths = {platform: f'.test-results/server-platform-{platform}.json' for platform in PLATFORMS}
    inputs = {path: digest for path, digest in server['hashes'].items() if path not in paths.values()}
    reports = {}
    for platform, path in paths.items():
        binding = bindings[platform]
        if (not isinstance(binding, dict) or binding.get('report') != path
                or path not in server['hashes'] or binding.get('sha256') != server['hashes'][path]):
            raise ValueError('Expected bound ' + platform + ' coverage report')
        content = (root / path).read_bytes()
        if hashlib.sha256(content).hexdigest() != binding['sha256']:
            raise ValueError('Stale bound ' + platform + ' coverage report')
        observed = json.loads(content)
        require_platform_inputs(observed, platform, inputs, server['assemblyVersion'])
        if observed['assemblySha256'] != binding.get('assemblySha256'):
            raise ValueError('Bound server coverage has the wrong assembly for ' + platform)
        reports[platform] = observed
    selected = server.get('assemblyPlatform')
    if selected not in reports or reports[selected]['assemblySha256'] != server.get('assemblySha256'):
        raise ValueError('Server release DLL does not match the selected platform assembly')
    tests = combined_tests(reports['windows']['tests'], reports['linux']['tests'])
    if server.get('tests') != tests:
        raise ValueError('Combined server test inventory differs from the native results')


def _verify(root=ROOT, candidate=False, public=False, archive=None, public_key=None):
    root = Path(root)
    out = root / '.test-results'
    policy_path=root/'tools/release-policy.json'
    policy=json.loads(policy_path.read_text(encoding='utf-8')) if policy_path.is_file() else {'private_beta_level':2}
    required_level=3 if public else policy.get('private_beta_level',2)
    if required_level not in (1,2,3):raise ValueError('Release policy has an invalid required level')
    reports = {}
    for name in REPORTS:
        path = out / name
        if not path.exists():
            raise ValueError('Missing ' + name + '; run the checks described in tools/TESTING.md')
        report = read_browser_receipt(path) if name=='browser-verification.json' else json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(report,dict):raise ValueError('Invalid checks receipt: '+name)
        if not report.get('passed'):
            raise ValueError('Failed checks: ' + name)
        errors = validate_hashes(report, root, name)
        if name=='unit-verification.json':errors += validate_current_unit_inputs(report,root)
        if errors:
            raise ValueError('Stale ' + name + ': ' + '; '.join(errors))
        reports[name] = report
    tree = ET.parse(root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj')
    version = tree.findtext('.//Version')
    if not version or any(tree.findtext('.//' + name) != version for name in ['AssemblyVersion', 'FileVersion']):
        raise ValueError('Project version fields disagree')
    server = reports['server-verification.json']
    binding = reports['binding-verification.json']
    unit = reports['unit-verification.json']
    floors = json.loads((root / 'tools/coverage-baseline.json').read_text(encoding='utf-8'))
    required_ui = ['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/repairs.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/services.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/preview.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/sidebar.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/boot.js',
                   'plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html']
    if not isinstance(floors.get('ui'),dict) or set(floors['ui'])!=set(required_ui):
        raise ValueError('Invalid coverage ceiling files')
    scopes = [('C#',server.get('coverage',{}),floors.get('server'),('lines','branches','methods'))]
    scopes += [(name,unit.get('coverage',{}).get('files',{}).get(name,{}),floors['ui'][name],('statements','branches','functions','lines')) for name in required_ui]
    for name,measurements,ceilings,metrics in scopes:
        failures=coverage_gaps(measurements,ceilings,metrics,name)
        if failures:raise ValueError('; '.join(failures))
    if server.get('assemblyVersion') != version:
        raise ValueError('Built assembly version disagrees with csproj')
    verify_server_platforms(root, server)
    dll = root / 'plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll'
    if not dll.is_file() or hashlib.sha256(dll.read_bytes()).hexdigest() != server.get('assemblySha256'):
        raise ValueError('Release DLL differs from the exercised server assembly')
    if binding.get('assemblySha256') != server.get('assemblySha256'):
        raise ValueError('Binding result is for a different assembly')
    if not all(binding.get('versions', {}).get(v+'.0') for v in required_binding_servers()):
        raise ValueError('Every required stable Jellyfin ABI result is required')
    meta = root / 'plugin/package/stage' / ('Velvetfin_' + version) / 'meta.json'
    if meta.exists() and json.loads(meta.read_text(encoding='utf-8'))['version'] != version:
        raise ValueError('meta.json version disagrees with csproj and assembly')
    if not candidate:
        if not binding.get('packaged'):
            raise ValueError('Bindings receipt must prove the exact packaged ZIP')
        package_proof = out / 'release-package-verification.json'
        if not package_proof.is_file():
            raise ValueError('Missing release-package-verification.json; bind the finished ZIP')
        proof = json.loads(package_proof.read_text(encoding='utf-8'))
        zip_path = Path(archive) if archive is not None else root / 'deliver' / f'Velvetfin-{version}.zip'
        if not zip_path.is_file() or proof.get('zipSha256') != hashlib.sha256(zip_path.read_bytes()).hexdigest():
            raise ValueError('Release ZIP differs from its package verification receipt')
        if binding.get('zipSha256') != proof['zipSha256']:
            raise ValueError('Bindings receipt covers a different ZIP')
        if proof.get('dllSha256') != server.get('assemblySha256') or proof.get('version') != version:
            raise ValueError('Release package receipt does not match the exercised DLL and version')
        # Hashing the archive alone cannot detect a stale or altered manifest.
        validate_release_archive(zip_path, version, server.get('assemblySha256'))
        report = release_report(root, required_level=required_level, archive=zip_path, public_key=public_key, public=public)
        blocking = list(report['automated_gaps']) + report['approval_gaps']
        if public:
            blocking += report['manual_gaps'] + report['future_level_gaps']
            for lane in ['manual','nas-probe']:
                if report['levels'].get(3,{}).get('lanes',{}).get(lane,{}).get('passed') is not True:
                    blocking.append('Public release requires completed '+lane+' evidence')
        if blocking:
            raise ValueError('Release report has blocking gaps: ' + '; '.join(blocking))
        validate_source_archive(root, version)
    return version

def release_report(root, required_level=2, write=True, archive=None, public_key=None, public=False):
    try:
        with unit_gate_snapshot(root):
            return _release_report(root,required_level,write,archive,public_key,public)
    except ValueError as error:
        if not str(error).startswith('Unit gate lock exists'):raise
        # A report may expose an unavailable live gate as a blocker; it cannot
        # qualify any previous receipt while another owner holds the snapshot.
        return _release_report(root,required_level,write,archive,public_key,public,unit_lock_error=str(error))


def verify(root=ROOT, candidate=False, public=False, archive=None, public_key=None):
    with unit_gate_snapshot(root):
        return _verify(root,candidate,public,archive,public_key)


if __name__ == '__main__':
    try:
        candidate = '--candidate' in sys.argv[1:]
        public = '--public' in sys.argv[1:]
        archive = Path(sys.argv[sys.argv.index('--zip')+1]) if '--zip' in sys.argv else None
        public_key = sys.argv[sys.argv.index('--public-key')+1] if '--public-key' in sys.argv else None
        version = verify(candidate=candidate, public=public, archive=archive, public_key=public_key)
    except (ValueError, KeyError, OSError, ET.ParseError, zipfile.BadZipFile, IndexError) as error:
        sys.exit(str(error))
    print(('Candidate gates passed' if candidate else 'Release gates passed') + ': current unit, server, browser, installer, packaging and real-ABI results; version ' + version)
