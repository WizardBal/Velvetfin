"""Run the real navigation suite in a separate disposable, source-frozen rig."""
from __future__ import annotations
import argparse
from datetime import datetime,timezone
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tools'))
from release_evidence import identity,capture_inputs,write_receipt,sha256

def main():
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--runtime',default='12.2',choices=['12.0','12.1','12.2','12.3'])
 parser.add_argument('--engine',default='chromium',choices=['chromium','firefox','webkit'])
 parser.add_argument('--layout',default='desktop',choices=['desktop','mobile','tv','desktop-legacy','mobile-legacy'])
 parser.add_argument('--zip',type=Path,default=ROOT/'.test-results/candidate/Velvetfin-1.2.0.20.zip')
 parser.add_argument('--only-id',default='')
 args=parser.parse_args()
 stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ');bundle=ROOT/'.test-results/navigation-inputs'/stamp;bundle.mkdir(parents=True)
 sources=[*list((ROOT/'tools/rig').glob('*.py')),ROOT/'tools/release_evidence.py',ROOT/'tools/unit-inputs.json',ROOT/'tools/perf/budgets.json',ROOT/'tools/rig/runtime-registry.json',ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json',ROOT/'plugin/tests/rig/seeded-people.json',ROOT/'plugin/tests/rig/fixture-assumptions.json',ROOT/'plugin/tools/rig/e2e/package.json',*list((ROOT/'plugin/tools/rig/e2e').glob('*.js')),*list((ROOT/'plugin/tools/rig/e2e').glob('*.json')),*list((ROOT/'plugin/tools/rig/test-provider').glob('*.cs')),*list((ROOT/'plugin/tools/rig/test-provider').glob('*.csproj'))]
 # The narrow native classification reads these actual stock artifacts. Retain
 # the original baseline runner/source manifest with them, never a fabricated
 # successful Velvetfin outcome.
 sources += [ROOT/f'.test-results/rig-receipts/run-84/journeys/stock-{kind}.json' for kind in ['Movie','Episode']]
 sources += list((ROOT/'.test-results/navigation-stock-context-inputs/20261025T061801306420Z').rglob('*.js'))
 sources += [ROOT/'.test-results/navigation-stock-context-inputs/20261025T061801306420Z/consumed-inputs.json']
 for source in sources:
  target=bundle/source.relative_to(ROOT);target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
 archive=bundle/'Velvetfin-1.2.0.20.zip';shutil.copy2(args.zip.resolve(),archive)
 candidate_seal=args.zip.resolve().parent/'candidate-verification.json'
 if candidate_seal.is_file():
  # rig.py authenticates the archive with this adjacent, original verification
  # receipt. Copy its bytes; never synthesize or rewrite a passing seal.
  shutil.copy2(candidate_seal,bundle/'candidate-verification.json')
 consumed=capture_inputs([p for p in bundle.rglob('*') if p.is_file()]+[Path(__file__).resolve()])
 consumed.update(capture_inputs([source for source in sources if '/.test-results/' in source.as_posix()]))
 before=identity(ROOT,archive)
 registry=json.loads((bundle/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'));runtime=ROOT/next(row['runtime'] for row in registry['servers'] if row['minor']==args.runtime)
 command=[sys.executable,'-u',str(bundle/'tools/rig/rig.py'),'--jellyfin',str(runtime),'--plugin',str(archive),'--browser-entry','navigation-cli.js','--runner-dir',str(bundle/'plugin/tools/rig/e2e'),'--journeys=','--library','small','--engine',args.engine,'--layout',args.layout,'--keep']
 log=bundle/'runner.log';env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(ROOT),'VELVETFIN_NAVIGATION_ONLY':args.only_id,'PYTHONUNBUFFERED':'1'}
 print(json.dumps({'navigationBundle':str(bundle),'runtime':args.runtime,'engine':args.engine,'layout':args.layout,'zipSha256':before['zipSha256']}),flush=True)
 started=time.monotonic()
 with log.open('w',encoding='utf-8') as handle:result=subprocess.run(command,cwd=ROOT,env=env,stdout=handle,stderr=subprocess.STDOUT)
 text=log.read_text(encoding='utf-8');match=re.search(r'"runDirectory":\s*"((?:[^"\\]|\\.)*)"',text);directory=ROOT/'.test-results/rig-receipts'/Path(json.loads('"'+match.group(1)+'"')).name if match else None
 raw_path=directory/'journeys/navigation-receipt.json' if directory else None
 raw=json.loads(raw_path.read_text(encoding='utf-8')) if raw_path and raw_path.is_file() else {'passed':False,'tests':[],'gaps':['navigation execution artifact missing']}
 summary=json.loads((directory/'run-summary.json').read_text(encoding='utf-8')) if directory and (directory/'run-summary.json').is_file() else {}
 offline=json.loads((directory/'offline-receipt.json').read_text(encoding='utf-8')) if directory and (directory/'offline-receipt.json').is_file() else {}
 errors=list(raw.get('gaps',[]))
 if result.returncode:errors.append('isolated rig returned '+str(result.returncode))
 for key in ['version','sourceSha256','dllSha256','zipSha256']:
  if identity(ROOT,archive)[key]!=before[key]:errors.append('release input changed during navigation: '+key)
 if summary.get('releaseEligible') is not True or summary.get('pluginZipSha256')!=before['zipSha256'] or summary.get('pluginDllSha256')!=before['dllSha256']:errors.append('installed rig identity differs from exact frozen candidate')
 if offline.get('passed') is not True:errors.append('loopback-only process sampling not proven')
 artifacts={'navigation':raw_path,'installed_summary':directory/'run-summary.json' if directory else None,'offline':directory/'offline-receipt.json' if directory else None,'execution_log':log}
 for kind,artifact in artifacts.items():
  if artifact is None or not artifact.is_file():errors.append('retained execution artifact missing: '+kind)
 consumed.update(capture_inputs([artifact for artifact in artifacts.values() if artifact is not None and artifact.is_file()]))
 report={**raw,'passed':raw.get('passed') is True and not errors,'identity':before,'consumed_inputs':consumed,'errors':errors,'duration_seconds':time.monotonic()-started,'receipt_directory':directory.relative_to(ROOT).as_posix() if directory else None,'raw_evidence':raw_path.relative_to(ROOT).as_posix() if raw_path and raw_path.is_file() else None,'execution_log':log.relative_to(ROOT).as_posix(),'raw_artifacts':{kind:artifact.relative_to(ROOT).as_posix() for kind,artifact in artifacts.items() if artifact is not None and artifact.is_file()},'environment':{'server':summary.get('runtimeVersion'),'engine':args.engine,'layout':args.layout,'library':'small'}}
 path=ROOT/f'.test-results/navigation-{args.runtime}-{args.engine}-{args.layout}.json';write_receipt(path,report,archive=archive)
 print(json.dumps({'passed':report['passed'],'tests':len(report['tests']),'passing':sum(row.get('passed') is True for row in report['tests']),'errors':errors,'report':str(path),'run':str(directory)}),flush=True)
 return 0 if report['passed'] else 1
if __name__=='__main__':raise SystemExit(main())
