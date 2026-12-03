"""Keep native logging settings; add the date and offset to owned console output."""
from copy import deepcopy
import hashlib,json
from pathlib import Path

SHORT='{Timestamp:HH:mm:ss.fff}'
FULL='{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz}'


def digest(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def prepare(runtime,config,artifacts):
    runtime=Path(runtime).resolve();config=Path(config).resolve();artifacts=Path(artifacts).resolve()
    if config.is_relative_to(runtime) or artifacts.is_relative_to(runtime):raise ValueError('Logging configuration must be in the owned run outside the runtime')
    source=runtime/'Resources/Configuration/logging.json';target=config/'logging.json'
    if target.exists() or target.is_symlink():raise ValueError('Owned logging override already exists')
    original=source.read_bytes();value=json.loads(original);configured=deepcopy(value)
    sinks=configured['Serilog']['WriteTo'];consoles=[sink for sink in sinks if sink.get('Name')=='Console']
    if len(consoles)!=1:raise ValueError('Native logging has no unique console sink')
    template=consoles[0]['Args']['outputTemplate']
    if template.count(SHORT)!=1:raise ValueError('Native console timestamp template differs')
    consoles[0]['Args']['outputTemplate']=template.replace(SHORT,FULL)
    config.mkdir(parents=True,exist_ok=True);artifacts.mkdir(parents=True,exist_ok=True)
    original_path=artifacts/'native-logging-original.json';configured_path=artifacts/'native-logging-config.json'
    if original_path.exists() or configured_path.exists():raise ValueError('Native logging artifacts already exist')
    original_path.write_bytes(original);target.write_text(json.dumps(configured,indent=2)+'\n',encoding='utf-8',newline='\n');configured_path.write_bytes(target.read_bytes())
    proof={'schema':'velvetfin-native-logging/v1','source':str(source),'configured':str(target),'sourceSha256':hashlib.sha256(original).hexdigest(),'configuredSha256':digest(target),'semanticDiff':[{'path':'/Serilog/WriteTo/'+str(sinks.index(consoles[0]))+'/Args/outputTemplate','before':template,'after':consoles[0]['Args']['outputTemplate']}]}
    proof['verification']=verify(proof)
    (artifacts/'native-logging-verification.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8',newline='\n')
    if not proof['verification']['passed']:raise ValueError('Native logging bytes changed during preparation')
    return proof


def verify(proof):
    try:
        issues=[]
        for field,key in [('source','sourceSha256'),('configured','configuredSha256')]:
            if digest(proof[field])!=proof[key]:issues.append('Native logging '+field+' bytes changed')
        return {'passed':not issues,'errors':issues}
    except (OSError,ValueError,KeyError,TypeError) as error:return {'passed':False,'errors':[str(error)]}
