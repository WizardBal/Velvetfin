"""Freeze the soak runner inputs, then supervise an eight-hour exact-ZIP rig."""
from __future__ import annotations
import argparse
from datetime import datetime,timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tools'))
from release_evidence import capture_inputs,identity,write_receipt

def freeze_inputs(root: Path, bundle: Path) -> None:
    provider = root / 'plugin/tools/rig/test-provider'
    browser = root / 'plugin/tools/rig/e2e'
    sources = [
        *(root / 'tools/rig').glob('*.py'),
        root / 'tools/flat_package.py',
        root / 'tools/release_evidence.py',
        root / 'tools/unit-inputs.json',
        root / 'tools/perf/budgets.json',
        root / 'plugin/tests/rig/seeded-people.json',
        provider / 'bin/Release/net10.0/Velvetfin.TestProvider.dll',
        provider / 'meta.json',
        *browser.glob('*.js'),
        *browser.glob('*.json'),
    ]
    for source in sources:
        target = bundle / source.relative_to(root)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('archive',type=Path);p.add_argument('--jellyfin',type=Path,default=ROOT/'.test-results/rig-runtime-12.2');p.add_argument('--hours',type=float,default=8);args=p.parse_args()
 archive=args.archive.resolve();assert archive.is_file() and archive.suffix=='.zip','exact candidate ZIP missing';assert args.hours>=8,'eight actual hours required'
 stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ');bundle=ROOT/'.test-results/rig-soak-inputs'/stamp;bundle.mkdir(parents=True)
 freeze_inputs(ROOT,bundle)
 consumed=capture_inputs([p for p in bundle.rglob('*') if p.is_file()]+[Path(__file__).resolve(),ROOT/'tools/release_evidence.py',ROOT/'plugin/tests/rig/seeded-people.json',ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json'])
 before=identity(ROOT,archive)
 frozen_provider=bundle/'frozen-provider';frozen_provider.mkdir();shutil.copy2(bundle/'plugin/tools/rig/test-provider/bin/Release/net10.0/Velvetfin.TestProvider.dll',frozen_provider/'Velvetfin.TestProvider.dll');shutil.copy2(bundle/'plugin/tools/rig/test-provider/meta.json',frozen_provider/'meta.json');consumed.update(capture_inputs([frozen_provider/'Velvetfin.TestProvider.dll',frozen_provider/'meta.json']))
 (bundle/'consumed-inputs.json').write_text(json.dumps(consumed,indent=2)+'\n',encoding='utf-8',newline='\n')
 env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(ROOT),'VELVETFIN_RIG_BUDGETS':str(bundle/'tools/perf/budgets.json'),'VELVETFIN_FROZEN_PROVIDER_DIR':str(frozen_provider),'PYTHONUNBUFFERED':'1'}
 cmd=[sys.executable,'-u',str(bundle/'tools/rig/rig.py'),'--jellyfin',str(args.jellyfin.resolve()),'--plugin',str(archive),'--program','--soak-hours',str(args.hours),'--fixture-profile','healthy-art','--journeys','','--seeds','0','--keep','--runner-dir',str(bundle/'plugin/tools/rig/e2e')]
 log=open(bundle/'supervisor.log','w',encoding='utf-8');proc=subprocess.Popen(cmd,cwd=ROOT,env=env,stdout=log,stderr=subprocess.STDOUT,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
 (bundle/'supervisor.json').write_text(json.dumps({'pid':proc.pid,'command':cmd,'identity':before,'bundle':str(bundle)},indent=2)+'\n',encoding='utf-8',newline='\n');print(json.dumps({'pid':proc.pid,'bundle':str(bundle),'status':'running'}),flush=True)
 code=proc.wait();log.close();after=identity(ROOT,archive);unchanged=all(before[k]==after[k] for k in ['version','sourceSha256','dllSha256','zipSha256'])
 write_receipt(bundle/'soak-supervisor-receipt.json',{'lane':'soak','passed':code==0 and unchanged,'exitCode':code,'unchangedProduction':unchanged,'consumed_inputs':consumed,'startIdentity':before,'bundle':str(bundle)},archive=archive)
 return 0 if code==0 and unchanged else 1
if __name__=='__main__':raise SystemExit(main())
