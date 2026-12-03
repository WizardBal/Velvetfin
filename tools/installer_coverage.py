"""Fail-closed installer interruption coverage and phase inventory validation."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import zipfile
from flat_package import validate_release_archive
from legacy_archive import LEGACY_FIXTURE_REL, write_legacy_nested_zip

MANIFEST_SHA256='60567a22cc4491dd30ba25988c6783fc4d1c3e27ccd18e237d30e6e0ef1f8666'
SCENARIOS=('fresh','same-version','legacy-nested')
RUNTIMES=('12.0','12.1','12.2','12.3')
PHASES=('before-retry','after-retry')

def manifest(root, *, layout=None):
    path=Path(root)/'tools/controls/installer-boundaries.json'
    data=path.read_bytes()
    if hashlib.sha256(data).hexdigest()!=MANIFEST_SHA256:raise ValueError('Reviewed installer boundary manifest changed')
    value=json.loads(data)
    layouts=value['layouts']
    if value['schema_version']!=3 or tuple(value['requiredRuntimes'])!=RUNTIMES or set(layouts)!={'flat','nested'}:
        raise ValueError('Reviewed installer manifest scope changed')
    if set(value['fixtures'])!=set(SCENARIOS)-{'fresh'}:
        raise ValueError('Reviewed installer fixtures changed')
    for scenarios in layouts.values():
        if set(scenarios)!=set(SCENARIOS) or [len(scenarios[s]) for s in SCENARIOS]!=[72,79,78]:
            raise ValueError('Reviewed installer checkpoints changed')
        for rows in scenarios.values():
            if any(not isinstance(row,list) or len(row)!=3 or any(type(x)!=int or x<1 for x in row) for row in rows):
                raise ValueError('Invalid installer boundary')
            if [row[0] for row in rows]!=list(range(2,len(rows)+2)) or any(a[2]!=b[1] for a,b in zip(rows,rows[1:])):
                raise ValueError('Discontinuous installer boundary sequence')
    if layout is None:
        return value
    if layout not in layouts:
        raise ValueError('Unknown installer archive layout')
    return {**value,'scenarios':layouts[layout]}

def validate_registry(registry):
    rows=[r['minor'] for r in registry['servers'] if r['channel']=='stable' and r['required']]
    if len(rows)!=len(RUNTIMES) or set(rows)!=set(RUNTIMES):raise ValueError('Installer runtime registry must contain exactly the four required stable runtimes')

def validate_trace(reviewed,scenario,rows):
    if scenario not in SCENARIOS or [list(row) for row in rows]!=reviewed['scenarios'][scenario]:raise ValueError('Installer trace differs from reviewed '+scenario+' boundaries')

def _validated_candidate_snapshot(archive, identity):
    data = Path(archive).read_bytes()
    if hashlib.sha256(data).hexdigest() != identity['zipSha256']:
        raise ValueError('Candidate ZIP differs from launch identity')
    snapshot = BytesIO(data)
    validate_release_archive(snapshot, identity['version'], identity['dllSha256'])
    return snapshot


def candidate_archive_layout(archive,identity):
    """Return the installation layout when the ZIP and DLL match the tested bytes."""
    try:
        with zipfile.ZipFile(_validated_candidate_snapshot(archive, identity)) as zipped:
            return 'flat' if 'Jellyfin.Plugin.Velvetfin.dll' in zipped.namelist() else 'nested'
    except (KeyError,TypeError,ValueError,OSError,zipfile.BadZipFile):
        return None


def candidate_archive_ok(archive,identity):
    return candidate_archive_layout(archive,identity) is not None

def prepare_reinstall_fixture(config,archive,identity,sentinel):
    try:
        snapshot = _validated_candidate_snapshot(archive, identity)
    except (KeyError, TypeError, ValueError, OSError, zipfile.BadZipFile) as error:
        raise ValueError('Reinstall candidate ZIP or DLL differs from launch identity') from error
    if Path(sentinel).name!=sentinel:raise ValueError('Invalid reinstall sentinel')
    folder=Path(config)/'plugins'/('Velvetfin_'+identity['version'])
    with zipfile.ZipFile(snapshot) as zipped:
        if 'Jellyfin.Plugin.Velvetfin.dll' in zipped.namelist():
            # Flat candidates have already passed the strict, root-only release
            # layout validator; keep the same installed directory as Jellyfin.
            folder.mkdir(parents=True,exist_ok=True)
            zipped.extractall(folder)
        else:
            zipped.extractall(Path(config)/'plugins')
    (folder/sentinel).write_bytes(b'owned obsolete reinstall fixture\n')
    return folder

def reinstall_pruned(config,version,sentinel):
    return not (Path(config)/'plugins'/('Velvetfin_'+version)/sentinel).exists()

def inventory_ok(scenario,phase,inventory,candidate,previous):
    if scenario not in SCENARIOS or phase not in PHASES or not isinstance(inventory,dict):return False
    for k,v in inventory.items():
        if not isinstance(k,str) or not isinstance(v,str):return False
        name=Path(k).name
        if v==candidate and name=='Jellyfin.Plugin.Velvetfin.dll':continue
        if scenario!='fresh' and v==previous and name=='Jellyfin.Plugin.Velvetfin.dll':continue
        return False
    candidate_installed=sum(k.startswith('plugins/Velvetfin_') and v==candidate and k.endswith('/Jellyfin.Plugin.Velvetfin.dll') for k,v in inventory.items())==1
    if phase=='after-retry':return candidate_installed
    return scenario=='fresh' or bool(inventory)

def file_inventory(root):
    root=Path(root)
    return {p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob('*') if p.is_file()}

def dll_inventory(files):
    return {k:v for k,v in files.items() if Path(k).name=='Jellyfin.Plugin.Velvetfin.dll'}

def native_inventory_ok(scenario,phase,checkpoint,before,after,retained,candidate,previous):
    protected='plugins/configurations/UserOwnedSettings.xml'
    if before!=checkpoint or protected not in before or after.get(protected)!=before[protected]:return False
    expected={k:after[k] for k in set(dll_inventory(after))|{protected}}
    return retained==expected and inventory_ok(scenario,phase,dll_inventory(before),candidate,previous) and inventory_ok(scenario,phase,dll_inventory(after),candidate,previous)

def phase_keys_errors(reviewed,tests):
    errors=[];expected={(s,*row,r,p) for s in SCENARIOS for row in reviewed['scenarios'][s] for r in RUNTIMES for p in PHASES};seen=set()
    if not isinstance(tests,list):return ['Installer tests malformed']
    for test in tests:
        if not isinstance(test,dict) or 'coverage' not in test:continue
        try:
            c=test['coverage'];key=(c['scenario'],*c['boundary'],c['runtime'],c['phase'])
            if key not in expected or key in seen:errors.append('Foreign or duplicate installer phase proof: '+str(key))
            seen.add(key)
            if test.get('passed') is not True or 'backend_evidence' not in test:errors.append('Installer phase proof did not qualify: '+str(key))
        except (KeyError,TypeError):errors.append('Malformed installer phase proof')
    if expected-seen:errors.append('Installer phase proofs missing: '+str(len(expected-seen)))
    return errors

def coverage_errors(root,proof):
    from release_evidence import confined
    root=Path(root)
    try:
        fixture=proof['candidateFixture']
        candidate=confined(root,fixture['path'])
        candidate_identity=proof['identity']
        layout=candidate_archive_layout(candidate,candidate_identity)
        if (layout is None or fixture['layout']!=layout or fixture['sha256']!=candidate_identity['zipSha256']
                or proof['consumed_inputs'].get(fixture['path'])!=fixture['sha256']):
            raise ValueError('Current reinstall candidate or layout differs')
        reviewed=manifest(root,layout=layout)
    except (AttributeError,KeyError,TypeError,ValueError,OSError):
        return ['Current installer archive or its reviewed layout is missing, changed or invalid']
    errors=phase_keys_errors(reviewed,proof.get('tests',[]))
    if hashlib.sha256((root/'plugin/package/install-velvetfin.sh').read_bytes()).hexdigest()!=reviewed['installerSha256']:errors.append('Installer source differs from reviewed manifest')
    try:
        traces=proof['traceEvidence'];consumed=proof['consumed_inputs']
        if set(traces)!=set(SCENARIOS):raise ValueError('Installer scenario traces incomplete')
        for scenario,ref in traces.items():
            data=confined(root,ref['path']).read_bytes();digest=hashlib.sha256(data).hexdigest()
            if ref['sha256']!=digest or consumed.get(ref['path'])!=digest:raise ValueError('Installer trace is unbound')
            validate_trace(reviewed,scenario,json.loads(data))
    except (KeyError,TypeError,ValueError,OSError):errors.append('Installer trace evidence missing, changed or incomplete')
    try:
        for scenario,fixture in reviewed['fixtures'].items():
            if scenario=='same-version':continue
            archive=confined(root,fixture['path'])
            if scenario=='legacy-nested' and fixture['path']==LEGACY_FIXTURE_REL and not archive.exists():
                write_legacy_nested_zip(archive)
            if hashlib.sha256(archive.read_bytes()).hexdigest()!=fixture['zipSha256']:raise ValueError('Historical archive changed')
            if proof.get('consumed_inputs',{}).get(fixture['path'])!=fixture['zipSha256']:raise ValueError('Historical archive is not bound')
            with zipfile.ZipFile(archive) as zipped:
                if hashlib.sha256(zipped.read(fixture['dll'])).hexdigest()!=fixture['dllSha256']:raise ValueError('Historical DLL changed')
    except (KeyError,TypeError,ValueError,OSError,StopIteration,zipfile.BadZipFile):return errors+['Historical installer fixture is missing or invalid']
    for test in proof.get('tests',[]):
        if not isinstance(test,dict) or 'coverage' not in test or 'backend_evidence' not in test:continue
        try:
            c=test['coverage'];ref=test['backend_evidence'];summary=json.loads(confined(root,ref['summary']['path']).read_bytes());raw=json.loads(confined(root,ref['receipt']['path']).read_bytes())
            directory=confined(root,ref['summary']['path']).parent
            checkpoint=directory.parent.parent
            if directory.name!=c['runtime']+'-'+c['phase'] or checkpoint.name!=c['scenario']+'-'+str(c['boundary'][0]):raise ValueError('Probe belongs to another checkpoint')
            config=checkpoint/c['phase']/'config'
            old_dll=summary['identity']['dllSha256'] if c['scenario']=='same-version' else reviewed['fixtures'].get(c['scenario'],{}).get('dllSha256');inventory=dll_inventory(file_inventory(config))
            if not config.is_dir() or summary.get('coverage')!=c or raw.get('coverage')!=c or summary.get('checkpointDllInventory')!=inventory or summary.get('previousDllSha256')!=old_dll:raise ValueError('Phase inventory or identity mismatch')
            if not inventory_ok(c['scenario'],c['phase'],inventory,summary['identity']['dllSha256'],old_dll):raise ValueError('Unexpected checkpoint DLL')
            native_path=directory/'native-file-inventory.json';native_bytes=native_path.read_bytes()
            if summary.get('nativeFileInventorySha256')!=hashlib.sha256(native_bytes).hexdigest():raise ValueError('Native file inventory changed')
            native=json.loads(native_bytes);before=native['before'];after=native['after']
            retained=file_inventory(directory/'native-retained-files')
            if not native_inventory_ok(c['scenario'],c['phase'],file_inventory(config),before,after,retained,summary['identity']['dllSha256'],old_dll):raise ValueError('Native copy or retained post-startup files differ from checkpoint')
            offline=json.loads((directory/'offline-receipt.json').read_bytes())
            if offline.get('passed') is not True or not offline.get('sampleCount') or offline.get('externalConnections')!=[]:raise ValueError('Native offline receipt missing or failed')
            if not str(summary.get('runtimeVersion','')).startswith(c['runtime']+'.'):raise ValueError('Actual runtime mismatch')
            if c['phase']=='after-retry' and 'Loaded assembly Jellyfin.Plugin.Velvetfin, Version='+summary['identity']['version'] not in confined(root,ref['log']['path']).read_text(encoding='utf-8'):raise ValueError('Candidate assembly missing from actual native log')
            if c['scenario']=='same-version' and c['phase']=='after-retry' and not reinstall_pruned(config,summary['identity']['version'],reviewed['fixtures']['same-version']['sentinel']):raise ValueError('Obsolete reinstall file survived')
        except (KeyError,TypeError,ValueError,OSError,AttributeError):errors.append('Installer phase evidence is invalid: '+str(test.get('name')))
    return errors
