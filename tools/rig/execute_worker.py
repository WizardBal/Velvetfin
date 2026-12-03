"""Execute one release lane from the frozen driver, not mutable workspace tools."""
from pathlib import Path
import json
import os
import sys
from frozen_python import install
guard=install(Path(__file__).resolve().parents[2],os.environ['VELVETFIN_WORKSPACE_ROOT'])
from run_matrix import execute_frozen

if __name__=='__main__':
    spec=json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    job=spec['job'];job[1]=Path(job[1])
    row=execute_frozen(job,Path(spec['bundle']),Path(spec['archive']),Path(spec['output']),spec['consumed'])
    proof=guard.evidence([Path(__file__)]);row['workerPythonImports']=proof
    issues=row.setdefault('pythonIsolationErrors',[])
    if proof['liveWorkspaceImports']:issues.append('Frozen worker imported live workspace tools')
    for relative,digest in {**proof['imports'],**proof['executedScripts']}.items():
        if spec['consumed'].get(relative)!=digest:issues.append('Worker Python import was not bound to frozen launch input: '+relative)
    row['passed']=row['passed'] and not issues
    (Path(spec['output'])/job[0]/'execution.json').write_text(json.dumps(row,indent=2)+'\n',encoding='utf-8')
    raise SystemExit(0 if row['passed'] else 1)
