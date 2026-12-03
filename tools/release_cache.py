"""Reuse actual passing lane evidence while retaining its original frozen inputs."""
import json
import math
from pathlib import Path
from release_evidence import freshness,validate_hashes,confined,unit_gate_snapshot,validate_current_unit_inputs,read_browser_receipt
from release_counts import journey_counts,control_counts,fault_counts
from soak_proof import soak_gaps
from navigation_evidence import navigation_gaps


def prepared_gallery(root,data):
    """A review gap may wait while long checks run, only with decoded images."""
    try:
        gallery=confined(root,data['gallery']);folder=gallery.parent
        if not gallery.is_relative_to((root/'.test-results/screenshots').resolve()):return False
        inputs=data['consumed_inputs']
        required=[gallery,folder/'review.json',folder/'compare-results.json']
        if any(path.relative_to(root).as_posix() not in inputs for path in required):return False
        review=json.loads(required[1].read_text(encoding='utf-8'));decoded=json.loads(required[2].read_text(encoding='utf-8'))
        entries=review['entries'];tests=data['tests']
        if not entries or len(entries)!=len(tests) or len(decoded)!=len(entries):return False
        names={entry['name'] for entry in entries}
        if len(names)!=len(entries) or names!={test['name'] for test in tests} or names!={row['name'] for row in decoded}:return False
        if any(review['identity'].get(key)!=data['identity'].get(key) for key in ['version','sourceSha256','dllSha256','zipSha256']):return False
        for entry in entries:
            path=confined(root,entry['current']);relative=path.relative_to(root).as_posix()
            if not path.is_relative_to(folder/'images') or inputs.get(relative)!=entry['sha256']:return False
            if not path.read_bytes().startswith(b'\x89PNG\r\n\x1a\n'):return False
            row=next(row for row in decoded if row['name']==entry['name'])
            if Path(row['current']).resolve()!=path:return False
            if any(not isinstance(row['result'].get(key),int) or isinstance(row['result'][key],bool) or row['result'][key]<=0 for key in ['width','height']):return False
        return True
    except (KeyError,ValueError,TypeError,AttributeError,OSError):return False


def _reusable(root:Path,path:Path,lane:str,archive:Path|None,level:int,require_zip:bool|None=None)->dict|None:
    if not path.is_file():return None
    try:
        data=read_browser_receipt(path) if path.name=='browser-verification.json' else json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data,dict):return None
        if lane=='unit' and path.resolve()==(root/'.test-results/unit-verification.json').resolve() and validate_current_unit_inputs(data,root):return None
        supplemental_browser = lane.startswith(('boundaries-', 'geometry-', 'environment-', 'appearance-'))
        if supplemental_browser and (data.get('schema_version') != 2 or not data.get('hashes')):
            return None
        fixture = lane == 'native-browser' or supplemental_browser
        issues=freshness(data,root,archive,require_zip=not fixture if require_zip is None else require_zip) if data.get('schema_version')==2 else validate_hashes(data,root,lane)
        if issues:return None
        if data.get('hashes') and validate_hashes(data,root,lane):return None
        if lane=='bindings' and archive:
            from release_evidence import sha256
            if data.get('packaged') is not True or data.get('zipSha256')!=sha256(archive):return None
        tests=data.get('tests')
        if not isinstance(tests,list) or not tests or any(not isinstance(test,dict) for test in tests):return None
        pending=lane=='screenshots' and bool(data.get('approval_gaps')) and not data.get('gaps')
        if lane=='screenshots' and not prepared_gallery(root,data):return None
        if not pending and (data.get('passed') is not True or data.get('gaps') or any(test.get('passed') is not True or test.get('skipped') or test.get('todo') for test in tests)):return None
        if lane=='rig' and journey_counts(data,level,root)[1]:return None
        if lane=='controls' and control_counts(root,data)[1]:return None
        if lane=='faults' and fault_counts(root,data,level)[1]:return None
        if lane=='preflight-validation' and (len(tests)!=41 or data.get('budget_validation') is not True or data.get('fullMatrixQualified') is not False or data.get('role')!='short28-journey9-profile4-phase-only'):return None
        if lane=='disk-full':
            from release_evidence import identity
            from disk_full_evidence import receipt_errors
            if receipt_errors(root,data,identity(root,archive,include_tests=False),archive):return None
        if lane=='settings-save-crash':
            from settings_recovery_evidence import receipt_errors
            if receipt_errors(root, data, data['identity'], archive):return None
        if lane=='navigation':
            from release_evidence import identity
            if navigation_gaps(root,data,identity(root,archive,include_tests=False)):return None
        if lane in {'endpoint-faults','scripted-recovery'}:
            from corpus_evidence import corpus_gaps
            from release_evidence import identity
            if corpus_gaps(root,data,identity(root,archive,include_tests=False),lane):return None
        if lane=='conflict-clock':
            from conflict_evidence import conflict_gaps
            from release_evidence import identity
            if conflict_gaps(root,data,identity(root,archive,include_tests=False)):return None
        if lane=='server-strings':
            from server_string_evidence import gaps as string_gaps
            from release_evidence import identity
            if string_gaps(root,data,identity(root,archive,include_tests=False)):return None
        if lane=='discovery':
            from discovery_evidence import gaps as discovery_gaps
            from release_evidence import identity
            if discovery_gaps(root,data,identity(root,archive,include_tests=False)):return None
        if lane in {'performance','leaks','soak'} and data.get('budget_validation') is not True:return None
        if lane=='performance' and level>=3 and any(test.get('report_only') is True for test in tests):return None
        if lane=='soak':
            sessions=[test.get('measurements',test.get('observations',{})) for test in tests]
            if not any(isinstance(session,dict) and session.get('forcedGC') is True and not soak_gaps(session) for session in sessions):return None
        return {'command':['reuse retained lane evidence'],'exit_code':1 if pending else 0,'reused':True,'receipt':path.relative_to(root).as_posix(),'approval_pending':pending}
    except (ValueError,KeyError,TypeError,AttributeError,OSError):return None


def reusable(root:Path,path:Path,lane:str,archive:Path|None,level:int,require_zip:bool|None=None)->dict|None:
    if lane=='unit' and path.resolve()==(root/'.test-results/unit-verification.json').resolve():
        try:
            with unit_gate_snapshot(root):return _reusable(root,path,lane,archive,level,require_zip)
        except ValueError:return None
    return _reusable(root,path,lane,archive,level,require_zip)
