"""Run full pinned Stryker campaigns and refuse incomplete or stale scores.

Install JS with `npm ci --prefix tools/mutation --ignore-scripts`; install .NET
with `dotnet tool install dotnet-stryker --version 5.0.0 --tool-path
tools/mutation/dotnet-tools`. Tool installation is separate from test execution.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import shutil
import stat
import tempfile
import importlib.util
import hashlib
import types
from datetime import datetime
_collector_path=Path(__file__).resolve()
_collector_bytes=_collector_path.read_bytes()
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
# Execute the captured bytes, then retain those same bytes in the launch bundle.
# A later edit of an unrelated shared validator cannot relabel this campaign.
_helper_path=Path(__file__).resolve().parents[1]/'release_evidence.py'
_helper_bytes=_helper_path.read_bytes()
_helper_module=types.ModuleType('release_evidence');_helper_module.__file__=str(_helper_path)
exec(compile(_helper_bytes,str(_helper_path),'exec'),_helper_module.__dict__)
sys.modules['release_evidence']=_helper_module
from release_evidence import ROOT, freshness, identity, sha256, write_receipt, capture_inputs
_web_helper_path=Path(__file__).resolve().parent/'web_fixtures.py'
_web_helper_bytes=_web_helper_path.read_bytes()
_web_helper=types.ModuleType('mutation_web_fixtures');_web_helper.__file__=str(_web_helper_path)
exec(compile(_web_helper_bytes,str(_web_helper_path),'exec'),_web_helper.__dict__)
provision_web_fixtures=_web_helper.provision_web_fixtures


def production_path(name: str) -> Path | None:
    normalized=name.replace('\\','/')
    marker='plugin/src/Jellyfin.Plugin.Velvetfin/'
    parts=normalized.split('/')
    if '..' in parts or normalized.count(marker)!=1:return None
    prefix,suffix=normalized.split(marker,1)
    # Relative production names and paths within this workspace are accepted;
    # arbitrary external paths that happen to share a suffix are not.
    if prefix and not prefix.startswith(ROOT.as_posix().rstrip('/')+'/'):
        return None
    base=(ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin').resolve()
    candidate=base/suffix
    if not candidate.is_file() or not candidate.resolve().is_relative_to(base):return None
    if {'bin','obj'} & set(Path(suffix).parts):return None
    return candidate


def applicable_review_files(languages: list[str]) -> list[Path]:
    # Only a recognized, different source language permits excluding a review.
    # Unreadable or malformed reviews stay in scope and fail validation.
    paths=[]
    for path in (ROOT/'tools/mutation').glob('*equivalents.json'):
        try:
            data=json.loads(path.read_text(encoding='utf-8'))
            source=data.get('source') if isinstance(data,dict) else None
            suffix=Path(source).suffix.lower() if isinstance(source,str) else ''
        except (ValueError,OSError):
            suffix=''
        source_language={'.cs':'dotnet','.js':'js','.html':'js'}.get(suffix)
        if source_language is None or source_language in languages:paths.append(path)
    return paths


def equivalent_records(language: str) -> tuple[list[dict],list[str]]:
    reviewed=[];errors=[]
    for path in applicable_review_files([language]):
        try:
            data=json.loads(path.read_text(encoding='utf-8'))
            if not isinstance(data,dict) or not isinstance(data.get('source'),str):raise ValueError('invalid review source')
        except (ValueError,OSError):
            errors.append('Equivalence review is stale or incomplete: '+path.name);continue
        source=production_path(data.get('source',''))
        if Path(data['source']).suffix.lower() not in {'.cs','.js','.html'} or data.get('schema_version')!=1 or not source or data.get('sourceSha256')!=sha256(source) or not data.get('reviewed_by'):
            errors.append('Equivalence review is stale or incomplete: '+path.name);continue
        for record in data.get('equivalents',[]):
            if not record.get('reason') or '\n' in record['reason'] or not record.get('location'):
                errors.append('Equivalence review has an incomplete reason or location: '+path.name);continue
            reviewed.append({**record,'source':source.relative_to(ROOT).as_posix(),'reviewed_by':data['reviewed_by'],'review_file':path.relative_to(ROOT).as_posix(),'campaignReportSha256':data.get('campaignReportSha256')})
    return reviewed,errors


def score_report(path: Path, language: str, project_root: Path | None = None) -> tuple[dict,list[str]]:
    data=json.loads(path.read_text(encoding='utf-8-sig'))
    files=data.get('files',{});mutants=[mutant for file in files.values() for mutant in file.get('mutants',[])]
    counts={}
    for mutant in mutants:counts[mutant.get('status','Missing')]=counts.get(mutant.get('status','Missing'),0)+1
    killed=counts.get('Killed',0);timeouts=counts.get('Timeout',0)
    surviving=counts.get('Survived',0)+counts.get('NoCoverage',0)
    denominator=killed+timeouts+surviving
    raw_score=100*(killed+timeouts)/denominator if denominator else 0
    reviews,gaps=equivalent_records(language);equivalents=[];survivors=[]
    reported_root=data.get('projectRoot')
    if project_root is not None and (not isinstance(reported_root,str) or Path(reported_root)!=project_root):
        gaps.append(language+': mutation report project root differs from the frozen source')
    for file,entry in files.items():
        source=production_path(file)
        source_matches=source is not None and entry.get('source')==source.read_text(encoding='utf-8')
        if not source_matches:
            gaps.append(language+': mutation report source differs from current production: '+file)
        for mutant in entry.get('mutants',[]):
            if mutant.get('status') not in {'Survived','NoCoverage'}:continue
            proof=next((record for record in reviews if source_matches and record['source']==source.relative_to(ROOT).as_posix()
                and record.get('mutatorName',record.get('mutator'))==mutant.get('mutatorName') and record['location']==mutant.get('location')
                and ((mutant.get('replacement') is not None and record.get('replacement')==mutant['replacement'])
                    or (record.get('campaignReportSha256')==sha256(path) and record.get('id')==mutant['id']))),None)
            item={'file':file,'id':mutant['id'],'status':mutant['status'],'mutator':mutant.get('mutatorName'),'location':mutant.get('location'),'replacement':mutant.get('replacement')}
            if proof:equivalents.append({**item,'reason':proof['reason'],'reviewed_by':proof['reviewed_by'],'review_file':proof['review_file']})
            else:survivors.append(item)
    adjusted_denominator=denominator-len(equivalents)
    score=100*(killed+timeouts)/adjusted_denominator if adjusted_denominator else 0
    target=80 if language=='js' else 85
    if not mutants or not denominator:gaps.append(language+': no measurable mutation results')
    if score<target:gaps.append(f'{language}: mutation score {score:.2f}% below {target}%')
    for status in ['Pending','NotRun','RuntimeError','Missing']:
        if counts.get(status):gaps.append(language+': unfinished mutants '+status+'='+str(counts[status]))
    # An unresolved survivor is a real test gap even when the initial aggregate
    # target is reached. Equivalent claims require a separate reviewed record.
    if survivors:gaps.append(language+': '+str(len(survivors))+' survivors need tests or an individually reviewed equivalence reason')
    if language=='js':
        required={'velvetfin.js','customize.js','details.js','repairs.js','browse.js','services.js','preview.js','sidebar.js','boot.js','configPage.html'}
        if not required<={Path(file).name for file in files}:gaps.append('JS mutation did not cover all production scripts')
    else:
        expected={p.relative_to(ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin').as_posix() for p in (ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin').rglob('*.cs') if not {'bin','obj'}&set(p.parts)}
        actual={str(file).replace('\\','/') for file in files}
        if any(not any(file.endswith(name) for file in actual) for name in expected):gaps.append('.NET mutation report omits production C# files')
    return {'name':language+' full mutation campaign','passed':not gaps,'score':score,'raw_score':raw_score,'equivalent_exclusions':len(equivalents),'equivalents':equivalents,'target':target,'counts':counts,'survivors':survivors,'report':path.relative_to(ROOT).as_posix(),'reportSha256':sha256(path),'behaviours':[]},gaps


def bind_collector_inputs(consumed: dict[str,str], collector_inputs: dict[str,str]) -> list[str]:
    errors=[]
    for path,digest in collector_inputs.items():
        if path in consumed and consumed[path]!=digest:
            errors.append('mutation collector input conflicts with executed input: '+path)
        else:
            consumed[path]=digest
    return errors


def freeze_xunit_sources(root: Path, bundle: Path) -> None:
    relative = Path('tests/server')
    sources = sorted(source for source in (root / relative).glob('*.cs') if source.is_file())
    if not sources:
        raise FileNotFoundError(f'No C# test sources under {relative}')
    destination = bundle / relative
    destination.mkdir(parents=True)
    for source in sources:
        shutil.copy2(source, destination / source.name)


def freeze_js_source(root: Path, destination: Path) -> None:
    from bootstrap_runtime import check_directories, redirected

    check_directories(root, destination.parent.relative_to(root))
    # On Windows, restoring os.environ can drop empty values from the native
    # inherited environment. Git still requires those explicit config values.
    index = subprocess.run(['git', 'ls-files', '--stage', '-z'], cwd=root, check=True,
                           stdout=subprocess.PIPE, env=os.environ.copy()).stdout
    if not index:
        raise ValueError('No tracked JavaScript mutation project inputs')
    destination.mkdir()
    checked_parents = set()
    for entry in index.rstrip(b'\0').split(b'\0'):
        attributes, encoded_name = entry.split(b'\t', 1)
        mode, _, stage = attributes.split()
        name = os.fsdecode(encoded_name)
        relative = Path(name)
        if mode not in {b'100644', b'100755'} or stage != b'0':
            raise ValueError('JavaScript mutation input is not a resolved regular Git file: ' + name)
        if relative.anchor or not relative.parts or '..' in relative.parts or '\\' in name:
            raise ValueError('Invalid JavaScript mutation input path: ' + name)
        if relative.parent not in checked_parents:
            check_directories(root, relative.parent)
            (destination / relative.parent).mkdir(parents=True, exist_ok=True)
            checked_parents.add(relative.parent)
        source = root / relative
        info = source.lstat()
        if redirected(info) or not stat.S_ISREG(info.st_mode):
            raise ValueError('JavaScript mutation input is redirected or not a regular file: ' + name)
        shutil.copy2(source, destination / relative)


def prepare_js_campaign(root: Path, bundle: Path, output: Path) -> tuple[Path, Path]:
    from bootstrap_runtime import check_directories, redirected

    if bundle.parent != output:
        raise ValueError('JavaScript mutation launch bundle must be under the mutation output')
    check_directories(root, bundle.relative_to(root))
    scratch = output / 'sandboxes'
    check_directories(root, scratch.relative_to(root), create=True)
    reports = {kind: output / ('js-mutation.' + kind) for kind in ('json', 'html')}
    for report in reports.values():
        try:
            info = report.lstat()
        except FileNotFoundError:
            continue
        if redirected(info) or not stat.S_ISREG(info.st_mode):
            raise ValueError('JavaScript mutation report path is redirected or not a regular file: ' + str(report))

    source = bundle / 'js-source'
    freeze_js_source(root, source)
    relative_config = Path('tools/mutation/stryker.config.json')
    options = json.loads((source / relative_config).read_text(encoding='utf-8'))
    options['tempDirName'] = str(scratch)
    for kind, report in reports.items():
        options[kind + 'Reporter']['fileName'] = str(report)
    config = bundle / relative_config
    check_directories(bundle, relative_config.parent, create=True)
    with config.open('x', encoding='utf-8', newline='\n') as stream:
        json.dump(options, stream, indent=2)
        stream.write('\n')
    return source, config


def unit_web_roots(bundle: Path) -> list[Path]:
    from bootstrap_runtime import web_paths
    return [Path('.test-results') / path for path in web_paths(bundle).values()]


def js_campaign_inputs(root: Path, launch: Path, web_roots: list[Path], frozen: dict[str,str], fixtures: list[Path]) -> dict[str,str]:
    web_prefixes = tuple((launch / path).relative_to(root).as_posix() + '/' for path in web_roots)
    fixture_keys = {path.relative_to(root).as_posix() for path in fixtures}
    return {name: digest for name, digest in frozen.items() if not name.startswith(web_prefixes) or name in fixture_keys}


def validate_js_sandbox_runtime(root: Path, out: Path, launch: Path, start: dict, bundle: dict) -> None:
    from bootstrap_runtime import check_directories, web_inventory
    from controls.run_controls import browser_runtime_files

    sandbox = Path(bundle['root']).resolve()
    if sandbox.parent != out / 'sandboxes':
        raise ValueError('sandbox outside mutation scratch')
    roots = unit_web_roots(launch)
    if start['runtime_web_roots'] != [path.as_posix() for path in roots]:
        raise ValueError('frozen unit web roots changed')

    launch_relative = launch.relative_to(root)
    sandbox_relative = sandbox.relative_to(root)
    web_inputs = {
        (sandbox_relative / Path(name).relative_to(launch_relative)).as_posix(): digest
        for name, digest in start['consumed_inputs'].items()
        if any(Path(name).is_relative_to(launch_relative / path) for path in roots)
    }
    actual_web = set()
    for path in roots:
        check_directories(sandbox, path)
        actual_web.update((sandbox_relative / path / name).as_posix()
                          for name, is_file in web_inventory(sandbox / path).items() if is_file)
    if not web_inputs or actual_web != web_inputs.keys():
        raise ValueError('sandbox unit web fixture inventory differs from campaign start')
    consumed = bundle['consumed_inputs']
    if any(consumed.get(name) != digest for name, digest in web_inputs.items()):
        raise ValueError('sandbox unit web fixture bytes differ from campaign start')

    browser = sandbox / '.test-results/playwright-browsers'
    runtime = set(bundle['runtime_inputs'])
    current = actual_web | {path.relative_to(root).as_posix() for path in browser_runtime_files(browser)}
    if not runtime or runtime != current or not runtime.issubset(consumed):
        raise ValueError('runtime inventory changed')


def main() -> int:
    from bootstrap_runtime import check_directories

    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--level',type=int,default=3);parser.add_argument('--zip',type=Path)
    parser.add_argument('--collect-only',action='store_true');parser.add_argument('--concurrency',type=int,default=4)
    parser.add_argument('--language',choices=['all','js','dotnet'],default='all')
    parser.add_argument('--timeout',type=int,default=28800)
    args=parser.parse_args();out=ROOT/'.test-results/mutation'
    check_directories(ROOT, out.relative_to(ROOT), create=True)
    selected=['js','dotnet'] if args.language=='all' else [args.language]
    gaps=[];tests=[];processes=[];consumed={}
    collector_inputs={path.relative_to(ROOT).as_posix():hashlib.sha256(contents).hexdigest()
        for path,contents in [(_collector_path,_collector_bytes),(_helper_path,_helper_bytes),(_web_helper_path,_web_helper_bytes)]}
    collector_inputs.update(capture_inputs([ROOT/'tools/bootstrap_runtime.py']))
    if 'js' in selected:
        collector_inputs.update(capture_inputs([ROOT/'tools/controls/run_controls.py']))
    if not args.collect_only:
        selection_test_files=['test_selection.cjs','test_coverage_bridge.cjs','test_fail_fast.cjs','test_input_capture_python.cjs']
        if 'js' in selected:selection_test_files.append('test_runtime_provision.cjs')
        selection_test=subprocess.run(['node','--test',*(str(ROOT/'tools/mutation'/name) for name in selection_test_files)],
            cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8')
        (out/'selection-selftests.log').write_text(selection_test.stdout,encoding='utf-8')
        if selection_test.returncode:return selection_test.returncode
        launch_bundle=Path(tempfile.mkdtemp(prefix='launch-inputs-',dir=out))
        base_inputs=[ROOT/'tools/mutation/run_mutation.py',ROOT/'tools/release_evidence.py',ROOT/'tools/unit-inputs.json',ROOT/'tools/mutation/package.json',ROOT/'tools/mutation/package-lock.json',ROOT/'tools/mutation/dotnet/stryker-config.json',ROOT/'tools/mutation/dotnet/MutationHarness.csproj',ROOT/'tools/mutation/dotnet/HarnessMutationTest.cs',ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json']
        base_inputs += [ROOT/'tools/mutation'/name for name in ['test_js.cjs','input_capture.cjs','runtime_provision.cjs','web_fixtures.py','vm_bootstrap.cjs','selection.cjs','assertion_reporter.cjs','fail_fast.cjs',*selection_test_files]]
        if 'js' in selected:base_inputs.append(ROOT/'tools/unit_inputs.cjs')
        else:base_inputs.append(ROOT/'tools/mutation/stryker.config.json')
        base_inputs += [ROOT/'tools/bootstrap_runtime.py',ROOT/'tools/controls/run_controls.py',ROOT/'tools/release_counts.py']
        base_inputs.append(ROOT/'tools/rig/runtime-registry.json')
        if 'dotnet' in selected:
            base_inputs.append(ROOT/'.test-results/server-verification.json')
            freeze_xunit_sources(ROOT,launch_bundle)
        base_inputs += [p for p in (ROOT/'plugin/harness').rglob('*') if p.is_file() and not {'bin','obj','.test-results','__pycache__'}&set(p.parts)]
        for path in base_inputs:
            destination=launch_bundle/path.relative_to(ROOT);destination.parent.mkdir(parents=True,exist_ok=True)
            if path==_helper_path:destination.write_bytes(_helper_bytes)
            elif path==_web_helper_path:destination.write_bytes(_web_helper_bytes)
            else:shutil.copy2(path,destination)
        # Stryker.NET builds this exact copied source/test project, keeping the
        # harness and its imports independent of later unrelated test edits.
        shutil.copytree(ROOT/'plugin/src',launch_bundle/'plugin/src',ignore=shutil.ignore_patterns('bin','obj','.test-results','__pycache__'))
        if (ROOT/'plugin/NuGet.config').is_file():shutil.copy2(ROOT/'plugin/NuGet.config',launch_bundle/'plugin/NuGet.config')
        if 'js' in selected:
            js_source,js_config=prepare_js_campaign(ROOT,launch_bundle,out)
            spec=importlib.util.spec_from_file_location('control_runtime_provision',ROOT/'tools/controls/run_controls.py')
            provision=importlib.util.module_from_spec(spec);spec.loader.exec_module(provision)
            js_fixture_paths=provision.provision_runtime(ROOT,launch_bundle)
            js_fixture_paths.extend(provision.provision_unit_web_inputs(ROOT,launch_bundle))
            js_web_roots=unit_web_roots(launch_bundle)
            metadata=ROOT/'tools/test-deps/node_modules/playwright-core/browsers.json'
            destination=launch_bundle/'tools/test-deps/node_modules/playwright-core/browsers.json'
            destination.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(metadata,destination)
        if 'dotnet' in selected:provision_web_fixtures(ROOT,launch_bundle,launch_bundle)
        proof_dir=launch_bundle/'proofs'
        frozen_inputs=capture_inputs([path for path in launch_bundle.rglob('*') if path.is_file()])
        for language in selected:
            start={'passed':False,'status':'running','consumed_inputs':frozen_inputs,'loadedHelperSha256':hashlib.sha256(_helper_bytes).hexdigest(),'proof_dir':proof_dir.relative_to(ROOT).as_posix()}
            if language=='js':
                start['runtime_web_roots']=[path.as_posix() for path in js_web_roots]
                start['consumed_inputs']=js_campaign_inputs(ROOT,launch_bundle,js_web_roots,frozen_inputs,js_fixture_paths)
            write_receipt(out/('campaign-start-'+language+'.json'),start,archive=args.zip)
        env=dict(os.environ,VELVETFIN_MUTATION_DEPS=str(ROOT/'tools/test-deps/node_modules'),
                 VELVETFIN_MUTATION_COVERAGE_DIR=str(proof_dir/'node-test-coverage'),VELVETFIN_MUTATION_BUNDLE_DIR=str(proof_dir/'node-test-bundles'),
                 VELVETFIN_MUTATION_KILL_DIR=str(proof_dir/'node-assertion-kills'),VELVETFIN_MUTATION_RUNTIME_SOURCE=str(launch_bundle),
                 VELVETFIN_RELEASE_ROOT=str(ROOT),DOTNET_CLI_TELEMETRY_OPTOUT='1')
        for key in ['VELVETFIN_TEST_JS','VELVETFIN_TEST_BOOT','VELVETFIN_TEST_CUSTOMIZE','VELVETFIN_TEST_DETAILS','VELVETFIN_TEST_REPAIRS','VELVETFIN_TEST_BROWSE','VELVETFIN_TEST_SERVICES','VELVETFIN_TEST_PREVIEW','VELVETFIN_AST_COVERAGE','VELVETFIN_MUTATION_TEST_FILES','__STRYKER_ACTIVE_MUTANT__']:env.pop(key,None)
        js=ROOT/'tools/mutation/node_modules/@stryker-mutator/core/bin/stryker.js'
        dotnet=ROOT/'tools/mutation/dotnet-tools'/('dotnet-stryker.exe' if os.name=='nt' else 'dotnet-stryker')
        commands={}
        if 'js' in selected:commands['js']=(js,['node',str(js),'run',str(js_config),'--concurrency',str(args.concurrency)],js_source)
        if 'dotnet' in selected:commands['dotnet']=(dotnet,[str(dotnet),'--skip-version-check','--config-file','stryker-config.json','--output',str(out/'dotnet')],launch_bundle/'tools/mutation/dotnet')
        for language,(executable,command,cwd) in commands.items():
            if not executable.is_file():gaps.append(language+': pinned mutation tool missing');continue
            log=(out/(language+'-run.log')).open('w',encoding='utf-8')
            process_env=dict(env)
            if language=='dotnet':process_env['VELVETFIN_WEB_FIXTURE_ROOT']=str(launch_bundle)
            if language=='js':
                process_env['VELVETFIN_MUTATION_RUNTIME_RECEIPT']=str(out/'campaign-start-js.json')
                process_env.pop('VELVETFIN_WORKSPACE_ROOT',None)
            process=subprocess.Popen(command,cwd=cwd,env=process_env,stdout=log,stderr=subprocess.STDOUT)
            processes.append((language,process,log,time.monotonic()))
        (out/'campaign-processes.json').write_text(json.dumps([{'language':language,'pid':process.pid,'command':process.args} for language,process,_,_ in processes],indent=2)+'\n')
        for language,process,log,started in processes:
            try:code=process.wait(timeout=max(1,args.timeout-(time.monotonic()-started)))
            except subprocess.TimeoutExpired:
                if os.name=='nt':subprocess.run(['taskkill','/PID',str(process.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                else:process.terminate()
                process.wait(timeout=30);code=None
            finally:log.close()
            if code not in (0,1):gaps.append(language+': mutation process did not complete (exit '+str(code)+')')
    candidates={'js':[out/'js-mutation.json'],'dotnet':sorted((out/'dotnet').rglob('mutation-report.json'),key=lambda p:p.stat().st_mtime,reverse=True)}
    for language,paths in candidates.items():
        if language not in selected:continue
        campaign=out/('campaign-start-'+language+'.json')
        started=None
        if not campaign.is_file():gaps.append(language+': campaign-start identity missing; unbound reports cannot pass')
        else:
            start=json.loads(campaign.read_text());gaps+=freshness(start,ROOT,args.zip,require_zip=args.level>=2)
            consumed.update(start.get('consumed_inputs',{}));started=datetime.fromisoformat(start['generated_at_utc']).timestamp()
        report=next((path for path in paths if path.is_file()),None)
        if report is None:gaps.append(language+': complete mutation report missing');continue
        if started and report.stat().st_mtime<started:gaps.append(language+': report predates the recorded campaign start')
        project_root=None
        if language=='js' and started and start.get('proof_dir'):
            project_root=(ROOT/start['proof_dir']).parent/'js-source'
        try:result,errors=score_report(report,language,project_root);tests.append(result);gaps+=errors;consumed.update(capture_inputs([report]))
        except (ValueError,KeyError,TypeError,OSError) as error:gaps.append(language+': invalid mutation report '+str(error))
        if language=='js' and started:
            bundles=[]
            proof_dir=ROOT/start.get('proof_dir','')
            if not start.get('proof_dir') or not proof_dir.resolve().is_relative_to(out.resolve()):
                gaps.append('JS mutation campaign proof directory missing or invalid');continue
            for path in (proof_dir/'node-test-bundles').glob('*.json'):
                if path.stat().st_mtime<started:continue
                bundle=json.loads(path.read_text())
                if bundle.get('infrastructure_failure'):gaps.append('JS mutation encountered a test infrastructure failure: '+path.name)
                else:
                    if bundle.get('diagnostic_test_filter'):gaps.append('JS mutation ran a diagnostic test filter and cannot establish the full-suite result')
                    try:
                        validate_js_sandbox_runtime(ROOT,out,proof_dir.parent,start,bundle)
                    except (KeyError,TypeError,ValueError,OSError) as error:gaps.append('JS mutation sandbox runtime evidence invalid: '+str(error))
                    bundles.append(bundle);consumed.update(bundle.get('consumed_inputs',{}))
            if not bundles:gaps.append('JS mutation consumed-runner snapshot missing')
            for proof in (proof_dir/'node-assertion-kills').glob('*.json'):
                if proof.stat().st_mtime>=started:consumed.update(capture_inputs([proof]))
    for review in applicable_review_files(selected):consumed.update(capture_inputs([review]))
    gaps+=bind_collector_inputs(consumed,collector_inputs)
    from release_evidence import validate_hashes
    gaps+=validate_hashes({'hashes':collector_inputs},ROOT,'mutation collector inputs')
    if consumed:
        gaps+=validate_hashes({'hashes':consumed},ROOT,'mutation consumed inputs')
    suffix='' if args.language=='all' else '-'+args.language
    write_receipt(ROOT/f'.test-results/mutation{suffix}-verification.json',{'passed':not gaps,'tests':tests,'gaps':gaps,'consumed_inputs':consumed,'collector_inputs':collector_inputs,'environments':[{'tools':{'StrykerJS':'10.1.1','Stryker.NET':'5.0.0'},'full':True,'languages':selected}]},archive=args.zip)
    print('\n'.join(gaps) if gaps else 'Both full mutation campaigns met their targets with all survivors reviewed')
    return 1 if gaps else 0


if __name__=='__main__':raise SystemExit(main())
