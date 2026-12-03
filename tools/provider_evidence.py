"""Re-derive offline metadata policy from actual native descriptor/readback bytes."""
import hashlib,json
from pathlib import Path
from rig.offline_providers import plan,verify
FILES=('offline-provider-options.json','offline-provider-verification.json')

def errors(summary,directory,root=None,consumed=None):
    issues=[]
    try:
        directory=Path(directory).resolve()
        if any((directory/name).resolve().parent!=directory for name in FILES):raise ValueError('Provider input escapes actual runtime')
        encoded={name:(directory/name).read_bytes() for name in FILES};options=json.loads(encoded[FILES[0]]);proof=json.loads(encoded[FILES[1]])
        config=proof['actualConfiguration'];folders=proof['actualVirtualFolders'];_,types,policy=plan(config,options);tier=summary['tier'];libraries=tier['libraries']
        metadata=config.get('MetadataOptions',[])
        if not isinstance(metadata,list) or len({row['ItemType'] for row in metadata})!=len(metadata):issues.append('Actual global provider type denominator is ambiguous')
        if not isinstance(libraries,list) or any(not isinstance(name,str) or not name for name in libraries) or len(libraries)!=len(set(libraries)):raise ValueError('Actual fixture library denominator malformed')
        if proof.get('passed') is not True or proof.get('errors')!=[] or proof.get('expectedTypes')!=types or proof.get('policy')!=policy:issues.append('Offline provider positive flag/policy does not match actual available descriptors')
        if not isinstance(folders,list) or len(folders)!=len(libraries) or sorted(folder['Name'] for folder in folders)!=sorted(libraries):issues.append('Offline provider readback does not cover every actual fixture library')
        issues.extend(verify(config,folders,types,policy['remoteProviderNames'],libraries))
        if any(folder.get('LibraryOptions',{}).get('EnableInternetProviders') is not False for folder in folders):issues.append('Actual library internet metadata providers remain enabled')
        for folder in folders:
            actual=folder.get('LibraryOptions',{});values=actual.get('TypeOptions',[])
            if not isinstance(values,list) or len({row['Type'] for row in values})!=len(values) or {row['Type'] for row in values}!={row['Type'] for row in types}:issues.append('Actual library provider type denominator differs')
            for field,key in [('DisabledSubtitleFetchers','disabledSubtitleFetchers'),('DisabledLyricFetchers','disabledLyricFetchers'),('DisabledMediaSegmentProviders','disabledMediaSegmentProviders')]:
                if not set(policy[key])<=set(actual.get(field) or []):issues.append('Actual library remote provider disable-list incomplete: '+field)
        if consumed is not None:
            for name,data in encoded.items():
                relative=(directory/name).relative_to(Path(root).resolve()).as_posix()
                if consumed.get(relative)!=hashlib.sha256(data).hexdigest():issues.append('Actual offline provider input is not bound: '+relative)
        if any((directory/name).read_bytes()!=data for name,data in encoded.items()):issues.append('Offline provider descriptor/readback bytes changed during validation')
    except (KeyError,ValueError,TypeError,OSError,AttributeError,UnicodeError) as error:issues.append('Actual offline metadata provider proof missing or malformed: '+str(error))
    return issues
