"""Shared release provenance. No annotation, skipped lane or empty run is a pass."""
from __future__ import annotations

from datetime import datetime, timezone
from contextlib import contextmanager
from contextvars import ContextVar
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import subprocess
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(os.environ.get('VELVETFIN_WORKSPACE_ROOT',str(Path(__file__).resolve().parents[1]))).resolve()
GENERATED_SOURCE_PARTS = frozenset({
    'bin', 'obj', 'node_modules', '__pycache__', '.test-results',
    '.artifacts', '.git', 'stage', 'plugindir', 'dotnet-tools',
})
SOURCE_ARCHIVE_REPOSITORY_FILES = (
    '.github/workflows/ci.yml',
    '.github/workflows/browser.yml',
    '.github/workflows/codeql.yml',
    '.github/workflows/release.yml',
    '.github/dependabot.yml',
    '.github/secret_scanning.yml',
    '.github/pull_request_template.md',
    '.github/ISSUE_TEMPLATE/bug_report.yml',
    '.github/ISSUE_TEMPLATE/feature_request.yml',
)
DLL = 'plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll'
BASE_LANES = frozenset({'unit', 'server', 'bindings', 'installer', 'packaging', 'hygiene', 'release-tooling', 'release-counts', 'release-backend', 'release-cache', 'server-performance-tooling', 'server-log-tooling', 'offline-provider-tooling', 'provider-evidence-tooling', 'installer-probe-tooling', 'server-string-tooling', 'native-dialog-tooling', 'sequence-shrinking-tooling', 'corpus-payload-tooling', 'library-fingerprint-tooling', 'inventory', 'inventory-selftests', 'signing', 'screenshot-tooling', 'lint'})

# Readers and the Node unit gate share one exclusive lock. Nested synchronous
# verification calls in the same context reuse the reader's ownership.
_UNIT_READ_OWNERS = ContextVar('unit_read_owners', default=frozenset())

# The collector and Python fixture builders share this fixed manifest.
UNIT_FIXED_INPUTS = frozenset(json.loads(Path(__file__).with_name('unit-inputs.json').read_text(encoding='utf-8')))


def generated_source_path(relative: str) -> bool:
    parts = PurePosixPath(relative.replace('\\', '/').casefold()).parts
    return not GENERATED_SOURCE_PARTS.isdisjoint(parts)


def private_source_path(relative: str) -> bool:
    relative = relative.casefold()
    path = PurePosixPath(relative)
    return (bool({'private', '.codex-attachments'}.intersection(path.parts))
            or any(part.endswith('.local.md') for part in path.parts)
            or 'release-review' in relative or 'project-brief' in relative
            or path.name.startswith('velvetfin-1.3-')
            or path.parts[:2] == ('docs', '1.3')
            or path.as_posix() in {'agents.md', 'claude.md', 'docs/deliveries.md', 'tools/real/make_owner_library.py'})


def coverage_gaps(measurements, ceilings, metrics, scope):
    """Validate raw counts against the same ratchet used by the production gates."""
    if not isinstance(ceilings,dict) or set(ceilings)!=set(metrics) or any(type(cap) is not int or cap<0 for cap in ceilings.values()):
        return [scope+': invalid coverage ceilings']
    if not isinstance(measurements,dict):
        measurements={}
    gaps=[]
    for metric in metrics:
        counts=measurements.get(metric,{})
        if not isinstance(counts,dict):counts={}
        total,covered=counts.get('total'),counts.get('covered')
        if type(total) is not int or total<=0 or type(covered) is not int or not 0<=covered<=total:
            gaps.append(scope+' '+metric+': invalid coverage counts; positive denominator required')
        elif total-covered>ceilings[metric]:
            gaps.append(scope+' '+metric+': '+str(total-covered)+' uncovered > '+str(ceilings[metric])+' allowed')
    return gaps

@contextmanager
def unit_gate_snapshot(root: Path):
    root=Path(root).resolve();key=str(root)
    owners=_UNIT_READ_OWNERS.get()
    if key in owners:
        yield
        return
    out=root/'.test-results';out.mkdir(parents=True,exist_ok=True)
    lock=out/'unit-gate.lock'
    try:descriptor=os.open(lock,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    except FileExistsError as error:raise ValueError('Unit gate lock exists; current unit verification is unavailable') from error
    token=_UNIT_READ_OWNERS.set(owners|{key})
    try:
        os.write(descriptor,json.dumps({'pid':os.getpid(),'purpose':'unit-evidence-reader'}).encode())
        yield
    finally:
        _UNIT_READ_OWNERS.reset(token)
        os.close(descriptor)
        lock.unlink()


def validate_current_unit_inputs(report: dict, root: Path) -> list[str]:
    """Bind additions/removals in the live gate's owning source selections.

    Frozen receipts use their explicit consumed inputs and never this live set.
    """
    root=Path(root).resolve()
    try:
        result=subprocess.run(['node',str(root/'tools/unit_inputs.cjs'),str(root)],
                              cwd=root,capture_output=True,text=True,encoding='utf-8',timeout=30)
        if result.returncode:
            return ['unit input inventory unavailable: '+result.stderr.strip()]
        names=json.loads(result.stdout)
        if not isinstance(names,list) or not names or any(not isinstance(name,str) for name in names):
            return ['unit input inventory unavailable: invalid collector output']
        current=set(names)
        if len(current)!=len(names) or not UNIT_FIXED_INPUTS<=current:
            return ['unit input inventory unavailable: incomplete collector output']
    except (OSError,ValueError,subprocess.TimeoutExpired) as error:
        return ['unit input inventory unavailable: '+str(error)]
    hashes=report.get('hashes',{})
    recorded=set(hashes) if isinstance(hashes,dict) else set()
    return ['unit input inventory changed: '+name for name in sorted(current^recorded)]


def read_browser_receipt(path: Path, *, with_bytes: bool = False):
    """Read finalized browser evidence under the runner's publication mutex.

    The canonical JSON remains compatible with existing report shapes, but a
    pass is usable only after owned gate cleanup and immutable run publication.
    """
    path=Path(path);lock=path.parent/'browser-gate.lock';guard=path.parent/'browser-gate.lock.publish'
    try:descriptor=os.open(guard,os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,'O_BINARY',0),0o600)
    except FileExistsError as error:raise ValueError('Browser receipt publication is active or its cleanup failed') from error
    identity=os.fstat(descriptor)
    nonce=secrets.token_hex(32).encode('ascii')
    def assert_owned():
        current=guard.lstat()
        # Windows may settle a newly created file's timestamps when its handle
        # closes. Timestamps are mutable metadata, not lock identity. The file
        # ID plus an unpredictable, exact nonce also rejects inode reuse.
        if guard.is_symlink() or (current.st_dev,current.st_ino)!=(identity.st_dev,identity.st_ino) or guard.read_bytes()!=nonce:
            raise ValueError('Browser publication lock was replaced')
    try:
        if os.write(descriptor,nonce)!=len(nonce):raise ValueError('Browser publication lock nonce write failed')
        if os.path.lexists(lock):raise ValueError('Browser gate is active or its cleanup failed')
        raw=path.read_bytes();report=json.loads(raw)
        finalization=report.get('finalization',{}) if isinstance(report,dict) else {}
        if not isinstance(finalization,dict):raise ValueError('Browser receipt is not finalized')
        relative=finalization.get('receipt')
        if finalization.get('protocol')!='browser-gate-finalization-v1' or not isinstance(relative,str) or not relative or '\\' in relative or ':' in relative or any(part in {'','.','..'} for part in relative.split('/')):
            raise ValueError('Browser receipt is not finalized')
        retained=path.parent/relative
        if retained.is_symlink() or not retained.resolve().is_relative_to(path.parent.resolve()) or retained.read_bytes()!=raw:
            raise ValueError('Browser final receipt changed')
        return (report,raw) if with_bytes else report
    finally:
        try:assert_owned()
        finally:os.close(descriptor)
        assert_owned()
        guard.unlink()


SOAK_WAIVER_POLICY = {'version':'1.2.0.20', 'status':'not_performed', 'authorization':'user explicitly waived eight-hour soak for private beta'}
SOAK_WAIVER_STATUS = {'status':'not_performed', 'waived':True, 'scope':'private beta 1.2.0.20', 'authorization':SOAK_WAIVER_POLICY['authorization']}

def private_beta_soak_waiver(root: Path, public: bool = False) -> bool:
    """Honor only the explicit, version-specific private beta decision."""
    if public: return False
    try:
        policy=json.loads((root/'tools/release-policy.json').read_text(encoding='utf-8'))
        project=root/'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        return policy.get('private_beta_soak_waiver') == SOAK_WAIVER_POLICY and ET.parse(project).findtext('.//Version') == '1.2.0.20'
    except (OSError, ValueError, ET.ParseError, AttributeError):
        return False


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def source_files(root: Path = ROOT, tests: bool = False) -> list[Path]:
    bases = ['tests', 'tools', 'plugin/harness', 'plugin/tests', 'plugin/tools'] if tests else ['plugin/src', 'plugin/package']
    files = []
    for base in bases:
        directory = root / base
        if directory.exists():
            for current,directories,names in os.walk(directory):
                folder = Path(current)
                relative = folder.relative_to(root)
                directories[:] = [name for name in directories
                                  if name.casefold() not in GENERATED_SOURCE_PARTS
                                  and not private_source_path((relative / name).as_posix())]
                files.extend(folder / name for name in names
                             if name.casefold() not in GENERATED_SOURCE_PARTS
                             and not private_source_path((relative / name).as_posix()))
    for name in (['tools/coverage-baseline.json'] if tests else ['LICENSE', 'plugin/CHANGELOG.md']):
        if (root / name).is_file(): files.append(root / name)
    return sorted(set(files), key=lambda p: p.relative_to(root).as_posix())


def tree_hash(root: Path, files: list[Path]) -> str:
    digest = hashlib.sha256()
    for path in files:
        digest.update(path.relative_to(root).as_posix().encode() + b'\0' + bytes.fromhex(sha256(path)))
    return digest.hexdigest()


def identity(root: Path = ROOT, archive: Path | None = None, include_tests: bool = True) -> dict:
    root = Path(root)
    project = root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
    version = ET.parse(project).findtext('.//Version')
    dll = root / DLL
    result = {'version': version, 'sourceSha256': tree_hash(root, source_files(root)),
              'testsSha256': tree_hash(root, source_files(root, tests=True)) if include_tests else None,
              'dllSha256': sha256(dll) if dll.is_file() else None}
    if archive is not None:
        result['zipSha256'] = sha256(archive)
    return result


def write_receipt(path: Path, data: dict, root: Path = ROOT, archive: Path | None = None) -> None:
    run_identity=identity(root,archive)
    inputs=data.get('consumed_inputs')
    if inputs:
        run_identity['inputsSha256']=input_digest(inputs)
    data = {'schema_version': 2, 'generated_at_utc': now(), 'identity': run_identity, **data}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')


def confined(root: Path, relative: str) -> Path:
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()) or Path(relative).is_absolute():
        raise ValueError('Evidence path escapes the repository: ' + relative)
    return path


def input_digest(inputs: dict) -> str:
    return hashlib.sha256(json.dumps(inputs,sort_keys=True,separators=(',',':')).encode('utf-8')).hexdigest()


def capture_inputs(paths: list[str | Path], root: Path = ROOT) -> dict[str,str]:
    """Bind exact runner bytes and their adjacent required unit manifest.

    Retained collectors use the manifest beside their retained source, never
    the live workspace copy. Missing dependencies remain a hard failure.
    """
    result={}
    pending=list(paths)
    for item in pending:
        relative=Path(item).relative_to(root).as_posix() if Path(item).is_absolute() else Path(item).as_posix()
        path=confined(root,relative)
        if relative in result:continue
        if not path.is_file():raise ValueError('Consumed test input missing: '+relative)
        result[relative]=sha256(path)
        if path.parent.name=='tools' and path.name in {'release_evidence.py','unit_inputs.cjs'}:
            pending.append(path.with_name('unit-inputs.json'))
    if not result:raise ValueError('Consumed test input set cannot be empty')
    return result


def freshness(data: dict, root: Path = ROOT, archive: Path | None = None, require_zip: bool = False) -> list[str]:
    if not isinstance(data,dict):return ['receipt must be a JSON object']
    errors = []
    actual = identity(root, archive,include_tests=not bool(data.get('consumed_inputs')))
    recorded = data.get('identity', {})
    if not isinstance(recorded,dict):recorded={}
    for key in ['version', 'sourceSha256', 'dllSha256']:
        if not recorded.get(key) or recorded.get(key) != actual.get(key):
            errors.append('stale or missing release identity: ' + key)
    inputs=data.get('consumed_inputs')
    if inputs is not None:
        if not isinstance(inputs,dict) or not inputs:
            errors.append('consumed test inputs must be a nonempty path/hash map')
        else:
            errors+=validate_hashes({'hashes':inputs},root,'consumed test bundle')
            if recorded.get('inputsSha256')!=input_digest(inputs):errors.append('consumed test bundle digest is missing or altered')
            if not any(Path(path).suffix in {'.py','.js','.cjs','.mjs','.cs'} for path in inputs):errors.append('consumed test bundle contains no executable runner source')
    elif not recorded.get('testsSha256') or recorded['testsSha256']!=actual['testsSha256']:
        errors.append('stale or missing release identity: testsSha256')
    if require_zip and (not archive or not recorded.get('zipSha256') or recorded['zipSha256'] != actual.get('zipSha256')):
        errors.append('stale or missing exact ZIP identity')
    try:
        timestamp = datetime.fromisoformat(data['generated_at_utc'])
        if timestamp.tzinfo is None or timestamp > datetime.now(timezone.utc): raise ValueError()
    except (KeyError, TypeError, ValueError):
        errors.append('missing or invalid evidence timestamp')
    return errors


def validate_hashes(report: dict, root: Path, label: str, allow_empty: bool = False) -> list[str]:
    errors = []
    hashes = report.get('hashes')
    if not isinstance(hashes, dict) or (not hashes and not allow_empty):
        return [label + ': no hashed inputs']
    for relative, expected in hashes.items():
        try:
            path = confined(root, relative)
            if not path.is_file() or not re.fullmatch('[0-9a-f]{64}', str(expected)) or sha256(path) != expected:
                errors.append(label + ': stale input ' + relative)
        except (ValueError, OSError):
            errors.append(label + ': invalid input ' + relative)
    return errors


def source_archive_path(root: Path, relative: str) -> Path:
    """Require the source member itself to own the archived bytes."""
    path = root.resolve() / relative
    if confined(root, relative) != path:
        raise ValueError('Linked source ZIP input: ' + relative)
    return path


def validate_source_archive(root: Path, version: str) -> None:
    archive=root/'deliver'/f'Velvetfin-source-{version}.zip'
    if not archive.is_file():raise ValueError('Missing current source ZIP')
    with zipfile.ZipFile(archive) as zipped:
        names=zipped.namelist()
        if len({name.casefold() for name in names})!=len(names):raise ValueError('Source ZIP contains duplicate member paths')
        required={p.relative_to(root).as_posix() for p in source_files(root)}
        if required-set(names):raise ValueError('Source ZIP omits production inputs: '+', '.join(sorted(required-set(names))))
        missing_config = [name for name in SOURCE_ARCHIVE_REPOSITORY_FILES if (root / name).is_file() and name not in names]
        if missing_config:
            raise ValueError('Source ZIP omits repository configuration: ' + ', '.join(missing_config))
        for name in names:
            if '\\' in name or generated_source_path(name) or private_source_path(name):
                raise ValueError('Source ZIP includes a forbidden path: '+name)
            path=source_archive_path(root,name)
            if not path.is_file() or zipped.read(name)!=path.read_bytes():raise ValueError('Source ZIP differs from the current source: '+name)


def validate_level(data: dict, root: Path, level: int, archive: Path | None = None, public: bool = False) -> list[str]:
    """Validate completion from concrete artifacts, never just a passing boolean."""
    errors = freshness(data, root, archive, require_zip=level >= 2)
    if not isinstance(data,dict):return errors
    if data.get('level') != level: errors.append('release level does not match receipt filename')
    if data.get('passed') is not True: errors.append('receipt reports failure')
    for key in ['gaps', 'manual_gaps', 'approval_gaps', 'failures', 'environments', 'executed_behaviours', 'evidence']:
        if not isinstance(data.get(key), list): errors.append('missing list: ' + key)
    if any(not isinstance(data.get(key),list) for key in ['gaps','manual_gaps','approval_gaps','failures','environments','executed_behaviours','evidence']):return errors
    errors.extend(str(gap) for gap in data.get('gaps', []))
    if data.get('failures'): errors.append('receipt has recorded failures')
    inventory_path = root / 'plugin/tests/behaviours.yaml'
    if not inventory_path.is_file():
        errors.append('behavior inventory missing')
        return errors
    inventory = json.loads(inventory_path.read_text(encoding='utf-8'))['behaviours']
    known = {row['id'] for row in inventory}
    executed = data.get('executed_behaviours', [])
    if any(not isinstance(value,str) for value in executed):
        errors.append('executed behavior IDs must be strings');executed=[]
    if len(set(executed)) != len(executed) or not set(executed) <= known:
        errors.append('executed behavior IDs are duplicated or unknown')
    if data.get('total_behaviours') != len(known) or data.get('verified_behaviours') != len(set(executed)):
        errors.append('completion counts disagree with the inventory and executed IDs')
    automated = {row['id'] for row in inventory if row['level'] != 'manual'}
    if level>=2 and automated - set(executed): errors.append(f'{len(automated - set(executed))} automated behaviors have no passing execution proof')
    evidence = data.get('evidence', [])
    artifact_paths = {item.get('path') for item in evidence if isinstance(item,dict)}
    if not evidence: errors.append('no concrete execution artifacts')
    for item in evidence:
        try:
            path = confined(root, item['path'])
            if not path.is_file() or sha256(path) != item['sha256']: errors.append('stale execution artifact: ' + item['path'])
        except (KeyError, ValueError, OSError, TypeError): errors.append('invalid execution artifact')
    if not data.get('environments'): errors.append('no environments executed')
    base_lanes=BASE_LANES
    required_lanes = set(base_lanes)|{'rig', 'offline'}
    if level >= 2:
        required_lanes |= {'faults', 'endpoint-faults', 'scripted-recovery', 'conflict-clock', 'native-dialog', 'server-strings', 'discovery', 'pairwise', 'a11y', 'screenshots', 'performance', 'leaks', 'server-performance', 'navigation', 'install-recovery', 'installer-interruptions', 'security', 'controls', 'browser-engines'}
        required_lanes |= {'native-browser'}|{kind+'-'+engine for kind in ['boundaries','geometry','environment','appearance'] for engine in ['chromium','firefox','webkit']}
    waived = level >= 3 and not public and private_beta_soak_waiver(root)
    if level >= 3:
        # Marquee-only migration and coexistence campaigns are retired.
        required_lanes |= {'mutation', 'proxy', 'disk-full', 'settings-save-crash'}
        if not waived: required_lanes.add('soak')
        if waived and data.get('soak_status') != SOAK_WAIVER_STATUS:
            errors.append('private beta soak waiver must explicitly record not performed')
        status=data.get('soak_status',{})
        if not waived and isinstance(status,dict) and (status.get('waived') is True or status.get('status')=='not_performed'):
            errors.append('waived soak is not accepted for this release')
    lanes = data.get('lanes', {})
    if not isinstance(lanes,dict):errors.append('lanes must be an object');lanes={}
    if waived and 'soak' in lanes:errors.append('waived soak must not claim execution evidence')
    for lane in sorted(required_lanes):
        record = lanes.get(lane, {})
        if not isinstance(record,dict):record={}
        if record.get('passed') is not True or not record.get('evidence'):
            errors.append('required lane lacks passing execution evidence: ' + lane)
            continue
        if not isinstance(record['evidence'],list):errors.append('lane evidence must be a list: '+lane);continue
        for relative in record['evidence']:
            if relative not in artifact_paths:
                errors.append('lane points to an unhashed execution artifact: '+lane)
                continue
            try:
                proof_path=confined(root,relative)
                proof=read_browser_receipt(proof_path) if proof_path.name=='browser-verification.json' else json.loads(proof_path.read_text(encoding='utf-8'))
                if lane=='inventory':
                    if proof.get('passed') is not True:errors.append('underlying inventory checker reports failure')
                    fields=['uncovered','high_risk_without_rig_or_browser','manual_missing_checklist_line','unknown_ids_in_tests','part_a_unmapped']
                    if any(proof.get(key) for key in fields):errors.append('inventory execution has unresolved traceability gaps')
                    if proof.get('schema_version')==2:errors.extend(freshness(proof,root,require_zip=False))
                    if proof.get('hashes') or proof.get('schema_version')!=2:errors.extend(validate_hashes(proof,root,lane))
                elif proof.get('passed') is not True:
                    errors.append('underlying execution artifact is not passing: '+lane)
                if lane!='inventory':
                    fixture=lane=='native-browser' or lane.startswith(('boundaries-','geometry-','environment-','appearance-'))
                    if proof.get('schema_version')==2:
                        errors.extend(lane+': '+error for error in freshness(proof,root,archive,require_zip=level>=2 and lane not in base_lanes and not fixture))
                    if proof.get('hashes') or proof.get('schema_version')!=2:errors.extend(validate_hashes(proof,root,lane))
                    if lane in {'performance','leaks','soak'} and proof.get('budget_validation') is not True:errors.append('underlying lane lacks actual budget validation: '+lane)
                    if lane=='performance':
                        from perf.ownership_evidence import mobile_scroll_errors
                        errors.extend(mobile_scroll_errors(root,proof,data.get('identity',{})))
                    if lane=='performance' and level>=3 and any(isinstance(test,dict) and test.get('report_only') is True for test in proof.get('tests',[])):
                        errors.append('report-only performance does not qualify for Level 3')
                    if lane=='disk-full':
                        from disk_full_evidence import receipt_errors
                        errors.extend(receipt_errors(root,proof,identity(root,archive,include_tests=False),archive))
                    if lane=='settings-save-crash':
                        from settings_recovery_evidence import receipt_errors
                        errors.extend(receipt_errors(root, proof, data.get('identity', {}), archive))
                    if lane=='navigation':
                        from navigation_evidence import navigation_gaps
                        errors.extend(navigation_gaps(root,proof,identity(root,archive,include_tests=False)))
                    if lane in {'endpoint-faults','scripted-recovery'}:
                        from corpus_evidence import corpus_gaps
                        errors.extend(corpus_gaps(root,proof,identity(root,archive,include_tests=False),lane))
                    if lane=='conflict-clock':
                        from conflict_evidence import conflict_gaps
                        errors.extend(conflict_gaps(root,proof,identity(root,archive,include_tests=False)))
                    if lane=='native-dialog':
                        from native_dialog_evidence import native_dialog_gaps
                        errors.extend(native_dialog_gaps(root,proof,identity(root,archive,include_tests=False)))
                    if lane=='server-strings':
                        from server_string_evidence import gaps as string_gaps
                        errors.extend(string_gaps(root,proof,identity(root,archive,include_tests=False)))
                    if lane=='discovery':
                        from discovery_evidence import gaps as discovery_gaps
                        errors.extend(discovery_gaps(root,proof,identity(root,archive,include_tests=False)))
                    if lane=='soak':
                        from soak_proof import soak_gaps
                        sessions=[test.get('measurements',{}) for test in proof.get('tests',[]) if isinstance(test,dict)]
                        if not sessions or any(soak_gaps(session) for session in sessions):errors.append('underlying soak lacks actual eight-hour sample proof')
                if lane!='inventory' and (not isinstance(proof.get('tests'),list) or not proof['tests']):
                    errors.append('underlying execution artifact has no named test list: '+lane)
                elif lane!='inventory' and any(not isinstance(test,dict) or test.get('passed') is not True or test.get('skipped') or test.get('todo') for test in proof['tests']):
                    errors.append('underlying execution artifact contains failed or skipped tests: '+lane)
            except (ValueError,OSError,TypeError):errors.append('underlying execution artifact is invalid: '+lane)
    # The levels are cumulative. Flaky reruns never erase a failed attempt.
    if level >= 2:
        if not isinstance(data.get('fault_conditions'),int) or data['fault_conditions'] < (1000 if level == 3 else 200): errors.append('insufficient fault seeds')
        if not isinstance(data.get('journey_repetitions'),int) or data['journey_repetitions'] < 3: errors.append('each journey requires three complete runs')
        if not data.get('controls_total') or data.get('controls_caught') != data.get('controls_total'): errors.append('known-broken controls are missing or survived')
    return errors
