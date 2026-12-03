"""Retain a frozen normal-seed discovery campaign on the exact old19 archive.

This is the historical half of M4. It never qualifies a current release or
substitutes old-build failures for passing current regression replays.
"""
from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import datetime,timezone
import argparse
import hashlib
import json
from pathlib import Path
import zipfile
from run_matrix import ROOT,execute,freeze,LOADED_MATRIX_SOURCE
from discovery_evidence import OLD19

LOADED_SOURCE=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()


def baseline_identity(path):
    with zipfile.ZipFile(path) as archive:
        names=archive.namelist()
        manifests=[name for name in names if name.lower().endswith('/meta.json')]
        assemblies=[name for name in names if name.endswith('/Jellyfin.Plugin.Velvetfin.dll')]
        if len(manifests)!=1 or len(assemblies)!=1:raise ValueError('Historical archive must contain exactly one manifest and production assembly')
        meta=json.loads(archive.read(manifests[0]))
        if (meta.get('version') or meta.get('Version'))!='1.2.0.19':raise ValueError('M4 discovery requires the exact1.2.0.19 baseline')
        identity={'version':'1.2.0.19','zipPath':path.relative_to(ROOT).as_posix(),'zipSha256':hashlib.sha256(path.read_bytes()).hexdigest(),
                'dllMember':assemblies[0],'dllSha256':hashlib.sha256(archive.read(assemblies[0])).hexdigest()}
        if any(identity[key]!=value for key,value in OLD19.items()):raise ValueError('Historical archive does not match the trusted 1.2.0.19 ZIP and DLL')
        return identity


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline-zip',type=Path,required=True)
    parser.add_argument('--seeds',type=int,default=200)
    parser.add_argument('--workers',type=int,default=1)
    args=parser.parse_args()
    if not 1<=args.seeds<=200 or not 1<=args.workers<=3:parser.error('Use1–200 seeds and1–3 owned workers')
    archive=args.baseline_zip.resolve()
    if not archive.is_file() or not archive.is_relative_to(ROOT):parser.error('Historical archive must be an existing workspace file')
    identity=baseline_identity(archive);bundle,consumed=freeze()
    if hashlib.sha256((bundle/'tools/rig/run_discovery.py').read_bytes()).hexdigest()!=LOADED_SOURCE or hashlib.sha256((bundle/'tools/rig/run_matrix.py').read_bytes()).hexdigest()!=LOADED_MATRIX_SOURCE[1]:raise RuntimeError('Loaded discovery driver differs from its frozen copy')
    registry=json.loads((bundle/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
    runtime=ROOT/next(row['runtime'] for row in registry['servers'] if row['minor']=='12.2')
    output=ROOT/'.test-results/m4-baseline-campaign'/datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ');output.mkdir(parents=True)
    report={'schema':'m4-baseline-campaign/v1','role':'historical-discovery-only','baseline':identity,'startedAt':datetime.now(timezone.utc).isoformat(),
            'requestedSeeds':args.seeds,'expectedReleaseSeeds':200,'bundle':bundle.relative_to(ROOT).as_posix(),'consumed_inputs':consumed,
            'jobs':[],'discoveries':[],'completedSeeds':[],'setupFailures':[],'errors':[],
            'complete':False,'passed':False,'excludedClaims':['current candidate regression passes','Level3 qualification','current-build1000seed campaign']}
    def save():
        temporary=output/'campaign.tmp';temporary.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8',newline='\n');temporary.replace(output/'campaign.json')
    jobs=[]
    for first in range(1,args.seeds+1,12):
        count=min(12,args.seeds-first+1)
        extra=['--browser-entry','lifecycle-cli.js','--journeys=','--seeds',str(count),'--seed-start',str(first),'--fixture-profile','healthy-art',
               '--library','small','--library-root',str(ROOT/'.test-results/rig-library-corpus-v2')]
        jobs.append((first,count,['m4-old19-seeds-'+str(first)+'-'+str(first+count-1),runtime,extra]))
    save();print(json.dumps({'role':report['role'],'output':str(output),'jobs':len(jobs),'seeds':args.seeds}),flush=True)
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        pending={pool.submit(execute,job,bundle,archive,output,consumed):(first,count) for first,count,job in jobs}
        for future in as_completed(pending):
            first,count=pending[future]
            try:
                result=future.result();entry={key:result.get(key) for key in ['name','passed','exitCode','durationSeconds','receiptDirectory','log']}
                entry.update(firstSeed=first,seeds=count)
                directory=Path(result['receiptDirectory']);receipt=directory/'journeys/lifecycle-search-receipt.json';raw=receipt.read_bytes();data=json.loads(raw)
                entry['receipt']={'path':receipt.relative_to(ROOT).as_posix(),'sha256':hashlib.sha256(raw).hexdigest()}
                entry['observedSeeds']=[row['seed'] for row in data['records']]
                if entry['observedSeeds']!=list(range(first,first+count)):raise ValueError('Historical batch did not complete every exact scheduled seed')
                if not data.get('finishedAt') or data.get('firstSeed')!=first or data.get('seeds')!=count:raise ValueError('Historical batch has no complete matching execution scope')
                report['completedSeeds']+=entry['observedSeeds'];report['setupFailures']+=data['setupFailures']
                for finding in data['discoveries']:
                    report['discoveries'].append({**finding,'run':directory.name,'receipt':entry['receipt']})
                report['jobs'].append(entry)
                print(json.dumps({'completedSeeds':len(report['completedSeeds']),'firstSeed':first,'confirmedClasses':sorted({row['assertionId'] for row in report['discoveries'] if row.get('confirmed') is True}),'setupFailures':len(report['setupFailures'])}),flush=True)
            except Exception as error:report['errors'].append({'firstSeed':first,'seeds':count,'error':str(error)})
            save()
    report['finishedAt']=datetime.now(timezone.utc).isoformat();report['baselineUnchanged']=identity==baseline_identity(archive)
    report['complete']=not report['errors'] and sorted(report['completedSeeds'])==list(range(1,args.seeds+1))
    observed={row['assertionId'] for row in report['discoveries'] if row.get('confirmed') is True}
    report['passed']=report['complete'] and report['baselineUnchanged'] and not report['setupFailures'] and args.seeds==200 and {'initial-home-mount','home-recovers-after-clear','current-account-home'}<=observed
    save();print(json.dumps({'historicalPhasePassed':report['passed'],'complete':report['complete'],'completedSeeds':len(report['completedSeeds']),'confirmedClasses':sorted(observed),'errors':report['errors']}),flush=True)
    return 0 if report['passed'] else 1


if __name__=='__main__':raise SystemExit(main())
