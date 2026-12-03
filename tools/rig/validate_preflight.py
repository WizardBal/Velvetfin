"""Validate actual short-run journeys and independent metrics without replacing full lanes."""
from __future__ import annotations
import argparse,hashlib,json,os
from pathlib import Path
import subprocess,sys,tempfile

ROOT=Path(os.environ.get('VELVETFIN_WORKSPACE_ROOT',str(Path(__file__).resolve().parents[2])))
sys.path.insert(0,str(ROOT/'tools'))
from release_evidence import capture_inputs,confined,freshness,identity,sha256,write_receipt
from journey_evidence import proof_errors as journey_proof_errors
from perf.check_performance import LEAK_PHASES


def read(path):return json.loads(path.read_text(encoding='utf-8'))
def same_release(recorded,expected):return all(recorded.get(key)==expected[key] for key in ['version','sourceSha256','dllSha256','zipSha256'])


def measured_jobs(root,source,expected):
    jobs=source.get('independentMeasuredJobs');required={'12.2-performance-small','12.2-performance-large','12.2-leaks'}
    if not isinstance(jobs,list) or len(jobs)!=3 or {job.get('job') for job in jobs}!=required:raise ValueError('Exactly the three actual independent measured jobs are required')
    grouped={'performance':[],'leaks':[]};inputs={}
    for job in jobs:
        if job.get('passed') is not True:raise ValueError('Actual measured job failed: '+job['job'])
        directory=Path(job['receiptDirectory']).resolve()
        if not directory.is_relative_to((root/'.test-results/rig-receipts').resolve()):raise ValueError('Measured job escapes its retained rig directory')
        summary_path=directory/'run-summary.json';program_path=directory/'journeys/program-receipt.json';offline_path=directory/'offline-receipt.json'
        contents=[path.read_bytes() for path in [summary_path,program_path,offline_path]]
        summary,program,offline=map(json.loads,contents)
        inputs.update({path.relative_to(root).as_posix():hashlib.sha256(raw).hexdigest() for path,raw in zip([summary_path,program_path,offline_path],contents)})
        if summary.get('releaseEligible') is not True or not same_release(summary.get('identity',{}),expected):raise ValueError('Actual measured job source/DLL/ZIP differs')
        if summary.get('pluginDllSha256')!=expected['dllSha256'] or summary.get('pluginZipSha256')!=expected['zipSha256']:raise ValueError('Actually installed measured-job binary differs')
        if offline.get('passed') is not True or offline.get('sampleCount',0)<=0:raise ValueError('Actual measured job lacks loopback-only proof')
        lane='leaks' if job['job'].endswith('-leaks') else 'performance'
        records=[record for record in program.get('records',[]) if record.get('name')==lane]
        if len(records)!=1 or records[0].get('status')!='pass':raise ValueError('Actual measured program record failed or is absent')
        observation=records[0].get('observations') or {}
        perf_path=directory/'journeys/performance-receipt.json'
        if lane=='performance':
            perf_bytes=perf_path.read_bytes();perf=json.loads(perf_bytes)
            if perf.get('results')!=observation.get('results') or perf.get('mobileScroll')!=observation.get('mobileScroll'):
                raise ValueError('Raw performance records or mobile scroll differ from the actual measured program')
            for perf_input in [*directory.glob('*'),*(directory/'journeys').glob('*')]:
                if perf_input.is_file():inputs[perf_input.relative_to(root).as_posix()]=hashlib.sha256(perf_input.read_bytes()).hexdigest()
        for row in observation.get('phases' if lane=='leaks' else 'results',[]):
            if row.get('passed') is not True:raise ValueError('An actual measured phase/profile failed')
            measurement=row if lane=='leaks' else row.get('measurement')
            if not isinstance(measurement,dict):raise ValueError('Measured phase/profile has no actual numbers')
            test={'name':job['job']+'/'+str(row.get('name')),'passed':True,'measurements':measurement,'artifact':program_path.relative_to(root).as_posix()}
            if lane=='performance':test.update(rawEvidence={'path':perf_path.relative_to(root).as_posix(),'sha256':hashlib.sha256(perf_bytes).hexdigest(),'recordName':row['name']},summaryEvidence={'path':summary_path.relative_to(root).as_posix(),'sha256':hashlib.sha256(contents[0]).hexdigest()})
            grouped[lane].append(test)
    profiles=[(test['measurements'].get('profile'),test['measurements'].get('cpuThrottle',1)) for test in grouped['performance']]
    if any(not isinstance(cpu,int) or isinstance(cpu,bool) for _,cpu in profiles):raise ValueError('CPU throttle must be an actual recorded integer')
    if len(profiles)!=9 or len(set(profiles))!=9 or set(profiles)!={(name,cpu) for name in ['small-lan','large-lan','large-slow-nas'] for cpu in [1,4,6]}:raise ValueError('Preflight requires all nine actual unique profile/CPU combinations')
    leak_names=[test['measurements'].get('name') for test in grouped['leaks']]
    if len(leak_names)!=len(LEAK_PHASES) or set(leak_names)!=LEAK_PHASES.keys():
        raise ValueError('Preflight requires every actual leak phase once')
    return grouped,inputs


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--zip',type=Path,required=True);parser.add_argument('--receipt',type=Path,default=ROOT/'.test-results/rig-preflight-verification.json');args=parser.parse_args()
    archive=args.zip.resolve();before=identity(ROOT,archive,include_tests=False)
    parent=ROOT/'.test-results/preflight-validation';parent.mkdir(parents=True,exist_ok=True);folder=Path(tempfile.mkdtemp(dir=parent,prefix='inputs-'))
    inputs=capture_inputs([Path(__file__),ROOT/'tools/perf/check_performance.py',ROOT/'tools/perf/budgets.json',ROOT/'tools/soak_proof.py',ROOT/'tools/release_evidence.py',ROOT/'tools/journey_evidence.py',ROOT/'tools/availability_evidence.py',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json'])
    tests=[];gaps=[]
    try:
        copied=folder/'journey-source.json';copied.write_bytes(args.receipt.read_bytes());source=read(copied)
        issues=freshness(source,ROOT,archive,require_zip=True)
        if issues or source.get('passed') is not True or source.get('gaps'):raise ValueError('Actual short journey receipt is not current and passing: '+str(issues))
        journey_tests=source.get('tests',[])
        if len(journey_tests)!=28 or {test.get('journey') for test in journey_tests}!={f'J-{number:02d}' for number in range(1,29)}:raise ValueError('Short preflight requires every actual journey exactly once')
        inputs.update(source['consumed_inputs']);inputs.update(capture_inputs([copied]))
        raw_cache={}
        for test in journey_tests:
            if test.get('passed') is not True or set(test.get('assertions',[]))!={'visible','requests','state','console'}:raise ValueError('A preflight journey did not pass all four assertion kinds')
            raw_issues=journey_proof_errors(ROOT,test,source,raw_cache)
            if raw_issues:raise ValueError('Actual short journey setup/action evidence failed: '+str(raw_issues))
            raw=confined(ROOT,test['artifact'])
            if sha256(raw)!=test.get('artifactSha256'):raise ValueError('Actual journey program bytes changed')
            inputs.update(capture_inputs([raw]));tests.append(test)
        grouped,measured_inputs=measured_jobs(ROOT,source,before);inputs.update(measured_inputs)
        for lane,records in grouped.items():
            raw=folder/(lane+'-source.json');write_receipt(raw,{'passed':True,'tests':records,'consumed_inputs':inputs,'gaps':[]},archive=archive)
            command=[sys.executable,str(ROOT/'tools/perf/check_performance.py'),'--level','3','--zip',str(archive),'--lane',lane,'--from-receipt',str(raw),'--output-dir',str(folder/'validated')]
            process=subprocess.run(command,cwd=ROOT,capture_output=True,encoding='utf-8',timeout=120);(folder/(lane+'-validation.log')).write_text(process.stdout+process.stderr,encoding='utf-8',newline='\n')
            report=folder/'validated'/('performance-verification.json' if lane=='performance' else 'leak-verification.json')
            if process.returncode or not report.is_file():raise ValueError('Independent measured '+lane+' validator failed; see retained log')
            validated=read(report)
            if validated.get('passed') is not True or freshness(validated,ROOT,archive,require_zip=True):raise ValueError('Independent measured validation receipt is not current and passing')
            tests.extend(validated['tests']);inputs.update(validated['consumed_inputs']);inputs.update(capture_inputs([report]))
        if not same_release(identity(ROOT,archive,include_tests=False),before):raise ValueError('Production or exact candidate changed during short validation')
        from release_evidence import validate_hashes
        if validate_hashes({'hashes':inputs},ROOT,'short preflight inputs'):raise ValueError('Actual consumed preflight inputs changed during validation')
    except (ValueError,OSError,KeyError,TypeError,AttributeError,OverflowError,subprocess.SubprocessError) as error:gaps.append(str(error))
    inputs.update(capture_inputs([path for path in folder.rglob('*') if path.is_file()]))
    passed=not gaps and len(tests)==41
    write_receipt(ROOT/'.test-results/rig-preflight-validated.json',{'passed':passed,'budget_validation':passed,'role':'short28-journey9-profile4-phase-only','tests':tests,'gaps':gaps,'consumed_inputs':inputs,'fullMatrixQualified':False},archive=archive)
    print('\n'.join(gaps) if gaps else 'All 28 short journeys, nine performance profiles and four leak phases passed. Complete release matrix remains separate.')
    return 0 if passed else 1


if __name__=='__main__':raise SystemExit(main())
