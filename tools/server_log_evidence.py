"""Recheck the exact retained native log with the current strict scanner."""
import hashlib,importlib,json,sys
from pathlib import Path

_rig_dir=(Path(__file__).resolve().parent/'rig').resolve()
_scanner_path=_rig_dir/'server_log.py'
if not _scanner_path.is_file() or _scanner_path.resolve().parent!=_rig_dir:
    raise ImportError('Owned sibling server log scanner is missing or escaped its tool directory')
_rig=importlib.import_module('rig')
if {Path(p).resolve() for p in getattr(_rig,'__path__',())}!={_rig_dir}:
    raise ImportError('Rig package path differs from the owned sibling tools directory')
_prior=sys.modules.get('rig.server_log')
if _prior is not None and Path(getattr(_prior,'__file__','')).resolve()!=_scanner_path:
    raise ImportError('Preloaded server log scanner differs from the owned sibling source')
scanner_module=importlib.import_module('rig.server_log')
if Path(scanner_module.__file__).resolve()!=_scanner_path:
    raise ImportError('Server log scanner differs from the owned sibling source')
scan=scanner_module.scan

def errors(summary,directory,reference=None,log_reference=None):
    try:
        directory=Path(directory).resolve();declared=summary['serverLogVerification']
        if declared.get('passed') is not True or declared.get('receipt')!='server-log-verification.json':return ['Actual completed server log proof missing or failed']
        proof_path=directory/declared['receipt'];raw_path=directory/'stdout.log';proof_bytes=proof_path.read_bytes();raw_bytes=raw_path.read_bytes();digest=hashlib.sha256(proof_bytes).hexdigest()
        if declared.get('sha256')!=digest:return ['Server log proof differs from actual runtime summary hash']
        if reference is not None and (Path(reference['path']).name!=proof_path.name or reference.get('sha256')!=digest):return ['Server log proof reference differs from actual retained bytes']
        if log_reference is not None and (Path(log_reference['path']).name!='stdout.log' or log_reference.get('sha256')!=hashlib.sha256(raw_bytes).hexdigest()):return ['Backend log reference differs from scanned stdout bytes']
        proof=json.loads(proof_bytes);scenario=summary.get('scenario','fresh')
        if proof.get('schema')!='velvetfin-server-log/v1' or proof.get('passed') is not True or proof.get('scenario')!=scenario or proof.get('unexpected') or proof.get('errors'):return ['Native server log proof is not a clean scan of its actual scenario']
        if proof.get('log',{}).get('name')!='stdout.log' or proof['log'].get('bytes')!=len(raw_bytes) or proof['log'].get('sha256')!=hashlib.sha256(raw_bytes).hexdigest():return ['Scanned native stdout bytes differ']
        controlled=proof.get('controlledEvidence',[])
        if not isinstance(controlled,list):return ['Controlled server warning references malformed']
        if controlled and {row.get('path') for row in controlled}!={'journeys/program-receipt.json','provider-calls.jsonl'}:return ['Controlled server warnings lack the complete actual task/provider proof pair']
        for row in controlled:
            target=(directory/row['path']).resolve()
            if not target.is_relative_to(directory) or hashlib.sha256(target.read_bytes()).hexdigest()!=row.get('sha256'):return ['Controlled server warning evidence is missing, changed or outside its actual run']
        replay=scan(raw_path,scenario=scenario,data=Path(summary.get('runDirectory',str(directory))))
        if replay!=proof:return ['Independent native server log replay differs from retained proof']
        if raw_path.read_bytes()!=raw_bytes or proof_path.read_bytes()!=proof_bytes:return ['Native server log or proof changed during validation']
        return []
    except (KeyError,TypeError,ValueError,OSError,AttributeError,UnicodeError):return ['Actual retained native server log proof is missing or malformed']


def bound_errors(summary,directory,root,consumed):
    """The replayed log and all controlled-warning inputs are immutable lane inputs."""
    issues=errors(summary,directory)
    from provider_evidence import errors as provider_errors
    issues.extend(provider_errors(summary,directory,root,consumed))
    if issues:return issues
    try:
        directory=Path(directory).resolve();root=Path(root).resolve()
        proof=json.loads((directory/'server-log-verification.json').read_bytes())
        paths=[directory/'stdout.log',directory/'server-log-verification.json',*[directory/row['path'] for row in proof.get('controlledEvidence',[])]]
        for path in paths:
            relative=path.resolve().relative_to(root).as_posix()
            if consumed.get(relative)!=hashlib.sha256(path.read_bytes()).hexdigest():issues.append('Actual server-log evidence is not bound to consumed inputs: '+relative)
    except (KeyError,TypeError,ValueError,OSError,AttributeError):issues.append('Actual consumed server-log evidence missing or malformed')
    return issues
