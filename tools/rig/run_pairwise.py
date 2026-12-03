"""Execute every generated pairwise configuration against its actual server/browser."""
from __future__ import annotations
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import traceback

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tools'))
from pairwise import DIMENSIONS,generate,validate,all_pairs
from release_evidence import capture_inputs,identity,sha256,write_receipt,freshness
import j01_evidence
import journey_evidence
import server_log_evidence
from perf import ownership_evidence
LOADED_COLLECTORS=tuple((Path(module.__file__).resolve(),sha256(Path(module.__file__).resolve())) for module in (j01_evidence,journey_evidence,ownership_evidence,server_log_evidence,server_log_evidence.scanner_module))
if getattr(server_log_evidence._rig,'__file__',None):LOADED_COLLECTORS+=((Path(server_log_evidence._rig.__file__).resolve(),sha256(Path(server_log_evidence._rig.__file__).resolve())),)

def freeze(rows:list[dict])->tuple[Path,dict]:
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    bundle=ROOT/'.test-results/pairwise-inputs'/stamp;bundle.mkdir(parents=True)
    sources=[*list((ROOT/'tools/rig').glob('*.py')),*list((ROOT/'tools/rig').glob('*.json')),
        ROOT/'tools/pairwise.py',ROOT/'tools/release_evidence.py',ROOT/'tools/unit-inputs.json',ROOT/'tools/perf/budgets.json',ROOT/'plugin/tests/rig/seeded-people.json',
        ROOT/'plugin/tools/rig/e2e/package.json',*list((ROOT/'plugin/tools/rig/e2e').glob('*.js')),*list((ROOT/'plugin/tools/rig/e2e').glob('*.json'))]
    for source in sources:
        target=bundle/source.relative_to(ROOT);target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
    # The private entry point executes only this one configuration; the original
    # program remains retained as a distinct, hash-bound source file.
    runner=bundle/'plugin/tools/rig/e2e'
    shutil.copy2(runner/'program.js',runner/'program-core.js')
    shutil.copy2(runner/'pairwise-case.js',runner/'program.js')
    provider=bundle/'frozen-provider';provider.mkdir()
    original=ROOT/'plugin/tools/rig/test-provider'
    shutil.copy2(original/'bin/Release/net10.0/Velvetfin.TestProvider.dll',provider/'Velvetfin.TestProvider.dll');shutil.copy2(original/'meta.json',provider/'meta.json')
    for index,row in enumerate(rows,1):
        (bundle/f'configuration-{index:03d}.json').write_text(json.dumps(row,indent=2)+'\n',encoding='utf-8',newline='\n')
    inputs=[p for p in bundle.rglob('*') if p.is_file()]+[ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json']
    return bundle,capture_inputs(inputs)

def execute(index:int,row:dict,bundle:Path,archive:Path,runtimes:dict)->dict:
    folder=bundle/'results'/f'{index:03d}';folder.mkdir(parents=True);log=folder/'runner.log'
    layout='desktop-legacy' if row['layout']=='legacy' else row['layout']
    command=[sys.executable,'-u',str(bundle/'tools/rig/rig.py'),'--jellyfin',str(ROOT/runtimes[row['server']]),'--plugin',str(archive),
        '--program','--lane','journeys','--journeys','J-01,J-08,J-11','--engine',row['engine'],'--layout',layout,
        '--library',row['tier'],'--base-url',row['base_url'],'--runner-dir',str(bundle/'plugin/tools/rig/e2e'),'--repetitions','1','--keep']
    env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(ROOT),'VELVETFIN_PAIRWISE_CONFIG':str(bundle/f'configuration-{index:03d}.json'),
        'VELVETFIN_RIG_BUDGETS':str(bundle/'tools/perf/budgets.json'),'VELVETFIN_FROZEN_PROVIDER_DIR':str(bundle/'frozen-provider'),
        'PYTHONUNBUFFERED':'1','PYTHONIOENCODING':'utf-8','PYTHONUTF8':'1'}
    with log.open('w',encoding='utf-8') as handle:
        result=subprocess.run(command,cwd=ROOT,env=env,stdout=handle,stderr=subprocess.STDOUT)
    match=re.search(r'"runDirectory":\s*("(?:[^"\\]|\\.)*")',log.read_text(encoding='utf-8'))
    run=Path(json.loads(match.group(1))) if match else None
    proof=ROOT/'.test-results/rig-receipts'/run.name/'journeys/pairwise-case-receipt.json' if run else None
    record={'name':f'pairwise configuration {index:03d}','configuration':row,'passed':False,'behaviours':[],
        'exitCode':result.returncode,'log':log.relative_to(ROOT).as_posix(),'logSha256':sha256(log)}
    if proof and proof.is_file():
        data=json.loads(proof.read_text(encoding='utf-8'));record.update({'tests':data.get('tests',[]),'artifact':proof.relative_to(ROOT).as_posix(),'artifactSha256':sha256(proof)})
        try:
            people_path=proof.parents[1]/'people.json';people=json.loads(people_path.read_text(encoding='utf-8'))['users'];key={'admin':'admin','adult':'adult-history','new-adult':'adult-new','child':'child-pg','one-library':'one-library','arabic':'arabic'}[row['person']]
            problems=j01_evidence.pairwise_errors(data,row,people[key]['Id']);record['j01Errors']=problems;record['inputBindings']=capture_inputs([proof,people_path])
        except (OSError,KeyError,ValueError,TypeError) as error:problems=['pairwise actor/evidence unavailable: '+str(error)];record['j01Errors']=problems
        record['passed']=result.returncode==0 and data.get('passed') is True and {t['name'] for t in data.get('tests',[])}=={'J-01','J-08','J-11'} and all(t.get('passed') is True for t in data['tests']) and not problems
        if record['passed']:
            record['behaviours']=next(t.get('behaviours',[]) for t in data['tests'] if t['name']=='J-01')
    else:record['error']='actual pairwise case receipt missing'
    (folder/'execution.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8',newline='\n')
    print(record['name']+': '+('PASS' if record['passed'] else 'FAIL'),flush=True)
    return record

def main()->int:
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--zip',type=Path,required=True);parser.add_argument('--level',type=int,default=2);parser.add_argument('--workers',type=int,default=2);parser.add_argument('--only',help='diagnostic comma-separated one-based configuration numbers')
    args=parser.parse_args();archive=args.zip.resolve()
    if not archive.is_file():parser.error('exact candidate ZIP required')
    rows=generate(DIMENSIONS);bundle,consumed=freeze(rows);before=identity(ROOT,archive)
    for source,loaded_hash in LOADED_COLLECTORS:
        if sha256(source)!=loaded_hash:raise ValueError('Loaded pairwise validator changed: '+str(source))
        consumed[source.relative_to(ROOT).as_posix()]=loaded_hash
    registry=json.loads((bundle/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'));runtimes={r['minor']:r['runtime'] for r in registry['servers'] if r['channel']=='stable' and r['required']}
    selected={int(v) for v in args.only.split(',')} if args.only else set(range(1,len(rows)+1))
    records=[];gaps=[]
    if args.only:gaps.append('diagnostic partial pairwise run: '+args.only)
    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures={executor.submit(execute,i,row,bundle,archive,runtimes):i for i,row in enumerate(rows,1) if i in selected}
        for future in as_completed(futures):
            try:records.append(future.result())
            except Exception as error:
                index=futures[future]
                record={'name':f'pairwise configuration {index:03d}','configuration':rows[index-1],'passed':False,'error':str(error),'traceback':traceback.format_exc(),'behaviours':[]}
                records.append(record)
                (bundle/'results'/f'{index:03d}'/'execution.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8',newline='\n')
                print(record['name']+': infrastructure failure '+str(error),flush=True)
    actual=[record['configuration'] for record in records if record.get('passed') and record.get('configuration')]
    missing=validate(actual,DIMENSIONS)
    if missing:gaps.append(str(len(missing))+' declared pairs have no passing actual environment execution')
    if any(not record['passed'] for record in records):gaps.append('one or more pairwise configurations failed')
    after=identity(ROOT,archive)
    if any(before[key]!=after[key] for key in ['version','sourceSha256','dllSha256','zipSha256']):gaps.append('production or exact candidate changed during pairwise execution')
    outcomes=[bundle/'results'/f'{i:03d}'/'execution.json' for i in selected if (bundle/'results'/f'{i:03d}'/'execution.json').is_file()]
    if outcomes:consumed.update(capture_inputs(outcomes))
    for record in records:
        for relative,digest in record.get('inputBindings',{}).items():
            if relative in consumed and consumed[relative]!=digest:raise ValueError('Pairwise evidence changed: '+relative)
            consumed[relative]=digest
    write_receipt(ROOT/'.test-results/pairwise-verification.json',{'passed':not gaps,'tests':sorted(records,key=lambda r:r['name']),
        'consumed_inputs':consumed,'gaps':gaps,'dimensions':DIMENSIONS,'configurations':rows,'pairs_total':len(all_pairs(DIMENSIONS)),
        'pairs_missing':[list(pair) for pair in sorted(missing)],'configurations_executed':len(actual),'environments':actual},archive=archive)
    print('\n'.join(gaps) if gaps else 'All declared pairs executed with J-01, J-08 and J-11')
    return 0 if not gaps else 1

if __name__=='__main__':raise SystemExit(main())
