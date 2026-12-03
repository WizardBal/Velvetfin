"""Apply Jellyfin's documented offline Chromecast configuration in an owned copy."""
import hashlib,json,os,shutil,stat
from pathlib import Path

DOCUMENTATION='https://jellyfin.org/docs/general/clients/web-config/#google-chromecast'
CHROMECAST={'chromecastPlayer/plugin','plugins/chromecastPlayer/plugin'}

def digest(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def prepare_offline_webroot(source:Path,owned_directory:Path):
    source=Path(source).resolve(strict=True);owned=Path(owned_directory).resolve(strict=True)
    if not source.is_dir() or not owned.is_dir() or source==owned or source.is_relative_to(owned) or owned.is_relative_to(source):raise ValueError('Offline webroot must be in a separate caller-owned directory outside the runtime')
    destination=owned/'offline-native-web';receipt_path=owned/'offline-webroot.json';original_path=owned/'offline-webroot-original-config.json'
    if destination.exists() or receipt_path.exists() or original_path.exists():raise ValueError('Offline webroot destination already exists; never overwrite shared or prior run files')
    config=source/'config.json';original=config.read_bytes();value=json.loads(original)
    if not isinstance(value,dict) or not isinstance(value.get('plugins'),list) or any(not isinstance(item,str) for item in value['plugins']):raise ValueError('Official native web config plugins must be an explicit string list')
    removed=[item for item in value['plugins'] if item in CHROMECAST]
    if len(removed)>1:raise ValueError('Ambiguous duplicate Chromecast plugin entries in native config')
    configured={**value,'plugins':[item for item in value['plugins'] if item not in CHROMECAST]}
    paths=sorted(source.rglob('*'));files=[]
    for path in paths:
        if path.is_symlink() or getattr(path,'is_junction',lambda:False)() or not path.resolve().is_relative_to(source):raise ValueError('Native webroot contains an escaping link or junction')
        if path.is_file():files.append((path,path.relative_to(source),digest(path)))
    destination.mkdir();records=[]
    for path,relative,expected in files:
        target=destination/relative;target.parent.mkdir(parents=True,exist_ok=True)
        if relative.as_posix()=='config.json':
            # Never edit a hardlink to the shared runtime configuration.
            shutil.copy2(path,target);target.chmod(target.stat().st_mode|stat.S_IWRITE)
            if os.path.samefile(path,target):raise ValueError('Owned config unexpectedly aliases the shared runtime file')
            if removed:target.write_text(json.dumps(configured,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
            mode='copy-config'
        else:
            try:os.link(path,target);mode='hardlink'
            except OSError:shutil.copy2(path,target);mode='copy'
        actual=digest(target)
        if relative.as_posix()!='config.json' and actual!=expected:raise ValueError('Native bytes changed while preparing offline webroot: '+str(relative))
        if digest(path)!=expected:raise ValueError('Shared native runtime changed while preparing offline webroot: '+str(relative))
        records.append({'path':relative.as_posix(),'sourceSha256':expected,'configuredSha256':actual,'bytes':path.stat().st_size,'mode':mode})
    original_path.write_bytes(original)
    result={'schema_version':1,'profile':'official-offline-chromecast-disabled','documentation':DOCUMENTATION,'sourceWebroot':str(source),'configuredWebroot':str(destination),'originalConfigSha256':hashlib.sha256(original).hexdigest(),'configuredConfigSha256':digest(destination/'config.json'),'removedPlugins':removed,'semanticDiff':[{'path':'/plugins','before':value['plugins'],'after':configured['plugins']}] if removed else [],'otherConfigurationFieldsUnchanged':{key:item for key,item in value.items() if key!='plugins'}=={key:item for key,item in configured.items() if key!='plugins'},'files':records}
    result['verification']=verify_offline_webroot(result)
    if not result['verification']['passed']:raise ValueError('Prepared native webroot failed byte/config-only verification')
    receipt_path.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
    return destination,result

def verify_offline_webroot(receipt):
    source=Path(receipt['sourceWebroot']).resolve();destination=Path(receipt['configuredWebroot']).resolve();errors=[];records=receipt['files']
    expected={record['path'] for record in records}
    for label,base in [('source',source),('configured',destination)]:
        observed={path.relative_to(base).as_posix() for path in base.rglob('*') if path.is_file()}
        if observed!=expected:errors.append(label+' native file inventory changed')
        for record in records:
            path=(base/record['path']).resolve()
            if not path.is_relative_to(base) or not path.is_file() or digest(path)!=record['sourceSha256' if label=='source' else 'configuredSha256']:errors.append(label+' native bytes changed: '+record['path'])
    before=json.loads((source/'config.json').read_bytes());after=json.loads((destination/'config.json').read_bytes())
    wanted={**before,'plugins':[item for item in before['plugins'] if item not in CHROMECAST]}
    if after!=wanted or any(item in CHROMECAST for item in after['plugins']):errors.append('Native config changed beyond the documented Chromecast entry')
    if os.path.samefile(source/'config.json',destination/'config.json'):errors.append('Native config aliases shared runtime')
    return {'passed':not errors,'errors':errors,'sourceUnchanged':not any(error.startswith('source ') for error in errors),'nativeFileCount':len(records)}
