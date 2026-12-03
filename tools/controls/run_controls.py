"""Reintroduce each past bug in a disposable copy and require an assertion kill.

Compilation failures, runner errors and timeouts are gaps, never killed controls.
The fixed suite is run first so an unrelated failing suite cannot catch a control.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import platform
from contextlib import nullcontext

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from release_evidence import ROOT, sha256, identity, write_receipt, confined, capture_inputs
from release_counts import RETIRED_PART_A, assertion_failures, retired_control_manifest, xunit_server_assertion_failures
from mutation.web_fixtures import provision_web_fixtures
from bootstrap_runtime import read_regular, web_paths
from installer_coverage import manifest as installer_manifest
from legacy_archive import write_legacy_nested_zip

NATIVE_FILES = {
    'main.jellyfin.d0fe7ebed50c35511f89.css': 'eb16dc57ba5e34ffb42746e245bea2db6ec2c06df722ee7ab1aab084d7fb262d',
    'node_modules.@jellyfin.sdk.bundle.js': '3099b14b90b3940b4917108b630adbe250fc29b4f2d19d6737f46487aaf941fe',
    'main.jellyfin.bundle.js': '5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e',
    'node_modules.axios.bundle.js': 'd5af675fc6041e78db9918bd9464db7f4410fc51f484736a8bf296828920e34d',
    '78701.10911a248782664da343.chunk.js': 'e1d543f94450b1d8d58f5021527b42d36675798064df2e7702c6a37d74ec6e08',
    'node_modules.@tanstack.query-core.bundle.js': 'efd6fb458620923fc1dc34b5407761697a07a4895b48d907b37b8e072bc716c0',
    'node_modules.@tanstack.react-query.bundle.js': 'bb002208310a222476a272f8389fb33a7f7b6c35e00b715b1d304d25a478e1a2',
    'node_modules.react-dom.bundle.js': 'd40ac0dd2fca0fa59eba45b1205c416950173bcd493af3ae237be2c7961da78c',
    'node_modules.@mui.material.bundle.js': '847f30b3ac3d7a6f6eddab89f1ddf4d1c89dacc399d21b6c448455f97db7649d',
    'node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js': '5c8e9855ec855dc9805acef67cdb652482c092f637fcb55161fba3fad34455ed',
}


def chromium_debug_log(path: Path) -> bool:
    return (path.name == 'debug.log' and path.parent.name == 'chrome-headless-shell-win64'
            and re.fullmatch(r'chromium_headless_shell-\d+', path.parent.parent.name) is not None)


def browser_runtime_files(root: Path) -> list[Path]:
    return [path for path in root.rglob('*') if path.is_file() and not chromium_debug_log(path)]


def provision_runtime(source: Path, target: Path, native_pins: dict = NATIVE_FILES) -> list[Path]:
    """Copy the pinned native fixtures and the installed Chromium used by unit tests."""
    native = source/'.test-results/rig-runtime-12.2/jellyfin-web'
    destination = target/'.test-results/rig-runtime-12.2/jellyfin-web'
    destination.mkdir(parents=True, exist_ok=True)
    copied = []
    for name, digest in native_pins.items():
        src, dst = native/name, destination/name
        if not src.is_file() or sha256(src) != digest:
            raise ValueError('missing or unpinned native runtime fixture: '+name)
        shutil.copy2(src, dst)
        if sha256(dst) != digest: raise ValueError('native runtime fixture copy changed: '+name)
        copied.append(dst)
    metadata = source/'tools/test-deps/node_modules/playwright-core/browsers.json'
    metadata_bytes = metadata.read_bytes()
    browsers = json.loads(metadata_bytes)['browsers']
    executables = ({'chromium':'chrome-win64/chrome.exe','chromium-headless-shell':'chrome-headless-shell-win64/chrome-headless-shell.exe','firefox':'firefox/firefox.exe','webkit':'Playwright.exe'} if os.name == 'nt' else
                   {'chromium':('chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing' if platform.machine() == 'arm64' else 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),'chromium-headless-shell':('chrome-headless-shell-mac-arm64/chrome-headless-shell' if platform.machine() == 'arm64' else 'chrome-headless-shell-mac-x64/chrome-headless-shell'),'firefox':'firefox/Nightly.app/Contents/MacOS/firefox','webkit':'pw_run.sh'} if sys.platform == 'darwin' else
                   {'chromium':('chrome-linux/chrome' if platform.machine() in ('aarch64','arm64') else 'chrome-linux64/chrome'),'chromium-headless-shell':('chrome-linux/headless_shell' if platform.machine() in ('aarch64','arm64') else 'chrome-headless-shell-linux64/chrome-headless-shell'),'firefox':'firefox/firefox','webkit':'pw_run.sh'})
    destination_browsers=target/'.test-results/playwright-browsers'
    for name, executable in executables.items():
        row=next(row for row in browsers if row['name']==name)
        revisions={str(row['revision']),*(str(value) for value in row.get('revisionOverrides',{}).values())}
        if not all(revision.isdigit() for revision in revisions): raise ValueError('invalid browser revision: '+name)
        candidates=[source/'.test-results/playwright-browsers'/(name.replace('-','_')+'-'+revision) for revision in revisions]
        installed=[browser for browser in candidates if (browser/executable).is_file()]
        if not installed: raise ValueError('missing pinned '+name+' executable')
        for browser in installed:
            before={path.relative_to(browser).as_posix():sha256(path) for path in browser_runtime_files(browser)}
            browser_copy=destination_browsers/browser.name
            shutil.copytree(browser,browser_copy,ignore=lambda directory,names: [
                name for name in names if chromium_debug_log(Path(directory)/name)])
            browser_files=browser_runtime_files(browser_copy)
            after={path.relative_to(browser_copy).as_posix():sha256(path) for path in browser_files}
            if before != after or before != {path.relative_to(browser).as_posix():sha256(path) for path in browser_runtime_files(browser)}:
                raise ValueError('pinned '+name+' inventory changed during copy')
            copied.extend(browser_files)
    metadata_copy=destination_browsers/'browsers.json'
    metadata_copy.write_bytes(metadata_bytes)
    if metadata.read_bytes()!=metadata_bytes: raise ValueError('Playwright browser metadata changed during copy')
    copied.append(metadata_copy)
    return copied


def verify_browser_resolution(source: Path, target: Path) -> None:
    """Ask the installed Playwright package for the host-specific engine paths."""
    browsers=target/'.test-results/playwright-browsers'
    code="const p=require(process.argv[1]); for(const n of ['chromium','firefox','webkit']) console.log(p[n].executablePath());"
    env=dict(os.environ,PLAYWRIGHT_BROWSERS_PATH=str(browsers))
    result=subprocess.run(['node','-e',code,str(source/'tools/test-deps/node_modules/playwright')],env=env,check=True,text=True,encoding='utf-8',stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    paths=result.stdout.splitlines()
    if len(paths)!=3 or any(not Path(path).is_file() or not Path(path).resolve().is_relative_to(browsers.resolve()) for path in paths):
        raise ValueError('Playwright resolves an unavailable or external browser')


def provision_unit_web_inputs(source: Path, target: Path) -> list[Path]:
    """Use the same native input selection as the normal unit gate."""
    result = subprocess.run(['node', 'tools/unit_inputs.cjs'], cwd=source,
                            capture_output=True, text=True, encoding='utf-8', timeout=30)
    if result.returncode:
        raise ValueError('unit input inventory unavailable: ' + result.stderr.strip())
    web_roots = [Path('.test-results')/path for path in web_paths(target).values()]
    copied = []
    for name in json.loads(result.stdout):
        relative = Path(name)
        if not any(relative.is_relative_to(web) for web in web_roots):
            continue
        origin, destination = confined(source, name), confined(target, name)
        contents = read_regular(origin)
        if not destination.exists():
            destination.parent.mkdir(parents=True, exist_ok=True)
            with destination.open('xb') as stream:
                stream.write(contents)
        if read_regular(destination) != contents or read_regular(origin) != contents:
            raise ValueError('unit web fixture changed during copy: ' + name)
        copied.append(destination)
    return copied


def provision_control_fixtures(source: Path, target: Path, unit: bool, server: bool, native_pins: dict = NATIVE_FILES) -> list[Path]:
    inputs=provision_runtime(source,target,native_pins) if unit else []
    if unit:
        inputs.extend(provision_unit_web_inputs(source,target))
        verify_browser_resolution(source,target)
    if server:
        receipt=target/'.test-results/server-verification.json'
        receipt.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(source/'.test-results/server-verification.json',receipt)
        fixtures=provision_web_fixtures(source,target,target)
        inputs.extend(target/relative for relative in fixtures)
        inputs.extend([receipt,target/'.test-results/mutation-web-fixtures.json'])
    return inputs


def provision_installer_fixture(source: Path, target: Path) -> Path:
    fixture = installer_manifest(source)['fixtures']['legacy-nested']
    origin, destination = (confined(root, fixture['path']) for root in (source, target))
    digest = fixture['zipSha256']
    if not origin.exists():
        write_legacy_nested_zip(origin)
    if not origin.is_file() or sha256(origin) != digest:
        raise ValueError('missing or changed reviewed installer fixture')
    if destination.exists() and sha256(destination) != digest:
        raise ValueError('conflicting installer fixture in control workspace')
    if not destination.exists():
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(origin, destination)
    if sha256(origin) != digest or sha256(destination) != digest:
        raise ValueError('reviewed installer fixture changed during copy')
    return destination


def execute_server_xunit(root: Path, log: Path, env: dict, method: str | None = None) -> tuple[int, list[str], str]:
    scratch_root = root / '.test-results'
    scratch_root.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='control-trx-', dir=scratch_root) as directory:
        command = ['dotnet', 'test', 'tests/server/Velvetfin.Tests.csproj', '-c', 'Release',
                   '--logger', 'trx;LogFileName=server.trx', '--results-directory', directory, '-v', 'q']
        if method is not None:
            command.extend(['--filter', 'FullyQualifiedName=' + method])
        try:
            result = subprocess.run(command, cwd=root, env=env, text=True, encoding='utf-8',
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180)
        except subprocess.TimeoutExpired as error:
            output = error.stdout or b''
            if isinstance(output, bytes):
                output = output.decode('utf-8', errors='replace')
            log.write_text(output + '\nServer xUnit runner timed out\n', encoding='utf-8')
            return 124, [], 'server xUnit runner timed out'
        try:
            trx = (Path(directory) / 'server.trx').read_bytes().decode('utf-8')
        except (OSError, UnicodeError):
            log.write_text(result.stdout, encoding='utf-8')
            return result.returncode, [], 'server xUnit runner produced no readable TRX'
        log.write_text(trx, encoding='utf-8', newline='')
        try:
            return result.returncode, xunit_server_assertion_failures(trx, result.returncode, method), ''
        except ValueError as error:
            return result.returncode, [], str(error)


def execute(root: Path, suite: str, log: Path, control: dict | None=None) -> tuple[int,list[str],str]:
    env=dict(os.environ,DOTNET_CLI_TELEMETRY_OPTOUT='1',DOTNET_NOLOGO='1',VELVETFIN_WORKSPACE_ROOT=str(root))
    for override in ['VELVETFIN_TEST_JS','VELVETFIN_TEST_BOOT','VELVETFIN_TEST_CUSTOMIZE','VELVETFIN_TEST_DETAILS','VELVETFIN_TEST_REPAIRS','VELVETFIN_TEST_BROWSE','VELVETFIN_TEST_SERVICES','VELVETFIN_TEST_PREVIEW','VELVETFIN_MUTATION_TEST_FILES']:
        env.pop(override,None)
    if suite=='server':
        env['VELVETFIN_WEB_FIXTURE_ROOT']=str(root)
        method = None
        if control is not None:
            method = control.get('xunit_test')
            if not isinstance(method, str) or not re.fullmatch(r'(?:[A-Za-z_]\w*\.)+[A-Za-z_]\w*', method, re.ASCII):
                log.write_text('Invalid xUnit test selector\n', encoding='utf-8')
                return 2, [], 'invalid xUnit test selector'
        return execute_server_xunit(root, log, env, method)
    elif suite=='installer': command=[sys.executable,'tools/check_installer.py']
    elif suite=='hygiene': command=[sys.executable,'tools/test_release_hygiene.py']
    elif suite=='packaging': command=[sys.executable,'tools/check_packaging.py']
    elif suite=='unit': command=['node',str(ROOT/'tools/mutation/test_js.cjs')]
    else: raise ValueError('unknown control suite '+suite)
    # The Node entry point must live in the isolated tree so source resolution
    # cannot accidentally test the unmutated original checkout.
    if suite=='unit': command=['node','tools/mutation/test_js.cjs']
    if suite=='unit' and control and control.get('test_file'):
        command=['node','--test','--test-reporter=tap','--test-reporter='+((root/'tools/mutation/assertion_reporter.cjs').resolve().as_uri()),'--test-reporter-destination=stdout','--test-reporter-destination=stdout','--test-name-pattern',control.get('test_pattern','VF-'),'--test-concurrency=1',control['test_file']]
    timeout = 30 * 60 if suite == 'unit' and control is None else 180
    try:
        result=subprocess.run(command,cwd=root,env=env,text=True,encoding='utf-8',stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=timeout)
    except subprocess.TimeoutExpired as expired:
        output = expired.stdout or b''
        if isinstance(output, bytes):
            output = output.decode('utf-8', errors='replace')
        log.write_text(output+f'\nTest runner timed out after {timeout} seconds\n',encoding='utf-8')
        return 124, [], 'test runner timed out'
    log.write_text(result.stdout,encoding='utf-8')
    patterns={'unit':r'^(?:not ok \d+ - |✖ )(.+)$','installer':r'^FAIL: (test_\w+).*$', 'hygiene':r'^FAIL: (test_\w+).*$', 'packaging':r'^FAIL: (test_\w+).*$'}
    failures=re.findall(patterns[suite],result.stdout,re.M)
    if suite=='unit':failures=assertion_failures(result.stdout,suite)
    if suite=='unit' and 'SyntaxError:' in result.stdout:return result.returncode,[],'mutated source does not parse'
    return result.returncode,failures,''


def copy_inputs(target: Path) -> None:
    (target/'.test-results').mkdir(parents=True,exist_ok=True)
    skip=shutil.ignore_patterns('node_modules','bin','obj','stage','__pycache__','.test-results','dotnet-tools')
    for name in ['plugin','tools','tests']: shutil.copytree(ROOT/name,target/name,ignore=skip)
    # Source archive tests read the real solution, repository config and workflow definitions.
    shutil.copytree(ROOT/'.github', target/'.github', ignore=skip)
    for name in ['package.json','package-lock.json','Velvetfin.slnx']:
        shutil.copy2(ROOT/name, target/name)
    for name in ['LICENSE','.gitattributes']:
        if (ROOT/name).is_file():shutil.copy2(ROOT/name,target/name)
    dependencies=target/'tools/test-deps/node_modules'
    dependencies.parent.mkdir(parents=True,exist_ok=True)
    if os.name=='nt':
        # Junction creation is delegated to Node, which supports it without an
        # elevated symlink privilege on Windows.
        code='require("node:fs").symlinkSync(process.argv[1],process.argv[2],"junction")'
        subprocess.run(['node','-e',code,str(ROOT/'tools/test-deps/node_modules'),str(dependencies)],check=True)
    else: dependencies.symlink_to(ROOT/'tools/test-deps/node_modules',target_is_directory=True)


def load_control_manifests(root: Path) -> list[dict]:
    manifests=[]
    for path in sorted((root/'tools/controls').rglob('*.json')):
        item=json.loads(path.read_text(encoding='utf-8'))
        if retired_control_manifest(root,path,item):continue
        if not isinstance(item,dict) or not {'id','behaviours','file','before','after','suite'} <= set(item):continue
        item['manifest']=path.relative_to(root).as_posix();manifests.append(item)
    return manifests


def apply_control_patch(original: bytes, item: dict) -> bytes:
    text = original.decode('utf-8')
    before, after = item['before'], item['after']
    newlines = text.count('\n')
    if newlines and newlines == text.count('\r\n'):
        before = before.replace('\r\n', '\n').replace('\n', '\r\n')
        after = after.replace('\r\n', '\n').replace('\n', '\r\n')
    if text.count(before) != item.get('occurrences', 1):
        raise ValueError('patch anchor changed or is ambiguous')
    return text.replace(before, after).encode('utf-8')


def control_configuration_errors(root: Path, manifests: list[dict]) -> list[str]:
    errors=[]
    for item in manifests:
        try:
            source=confined(root,item['file'])
            apply_control_patch(source.read_bytes(),item)
            test_file=item.get('test_file')
            if test_file and not confined(root,test_file).is_file():
                raise ValueError('named test file is missing: '+test_file)
        except (OSError,ValueError) as exc:
            errors.append(f"Control {item['id']} ({item['manifest']}): {exc}")
    return errors


def main() -> int:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--level',type=int,choices=[1,2,3],default=2)
    parser.add_argument('--zip',type=Path)
    parser.add_argument('--only',help='comma-separated Part A identifiers for a diagnostic partial run')
    args=parser.parse_args()
    manifests=load_control_manifests(ROOT)
    all_ids={row['id'] for row in manifests}
    total_controls=len(manifests)
    if args.only:
        selected=set(args.only.split(','));manifests=[m for m in manifests if m['id'] in selected]
    errors=control_configuration_errors(ROOT,manifests)
    if errors:
        print('\n'.join(errors),file=sys.stderr)
        return 1
    out=ROOT/'.test-results/controls';out.mkdir(parents=True,exist_ok=True)
    campaign=Path(tempfile.mkdtemp(prefix='campaign-',dir=out))
    previous=ROOT/'.test-results/controls-verification.json'
    if previous.is_file():shutil.copy2(previous,campaign/'previous-controls-verification.json')
    before=identity(ROOT,args.zip,include_tests=False)
    inventory=json.loads((ROOT/'plugin/tests/behaviours.yaml').read_text(encoding='utf-8'))['behaviours']
    part_a={str(source).split('review:Part A ',1)[1] for row in inventory for source in ([row['source']] if isinstance(row['source'],str) else row['source']) if 'review:Part A ' in str(source)}
    part_a-=RETIRED_PART_A
    gaps=['missing known-broken patch for Part A '+item for item in sorted(part_a-all_ids)]
    if args.only:
        gaps.append('diagnostic partial control selection: '+args.only)
    results=[];baseline={};baseline_logs={}
    # Retain the exact isolated source/test bundle as evidence. No later edit to
    # an unrelated test can rewrite which runner caught a historical defect.
    workspace=campaign/'inputs'
    workspace.mkdir()
    with nullcontext(workspace):
        copy_inputs(workspace)
        suites={item['suite'] for item in manifests}
        try:
            runtime_inputs=provision_control_fixtures(ROOT,workspace,'unit' in suites,'server' in suites)
            installer_input=provision_installer_fixture(ROOT,workspace) if 'installer' in suites else None
        except (OSError,ValueError,KeyError,StopIteration,subprocess.SubprocessError) as exc:
            gaps.append('isolated runtime or installer provisioning failed: '+str(exc))
            write_receipt(previous,{'passed':False,'tests':[],'controls_total':total_controls,'controls_caught':0,'gaps':gaps,'baseline':baseline,'campaign':campaign.relative_to(ROOT).as_posix()},archive=args.zip)
            return 1
        paths=[]
        for current,directories,names in os.walk(workspace):
            directories[:]=[name for name in directories if name not in {'bin','obj','node_modules','.test-results','__pycache__','dotnet-tools'}]
            paths.extend(Path(current)/name for name in names)
        paths.extend(runtime_inputs)
        consumed=capture_inputs(paths)
        installer_before=capture_inputs([installer_input]) if installer_input else {}
        runtime_before=capture_inputs(runtime_inputs) if runtime_inputs else {}
        for suite in sorted(suites):
            log=campaign/('fixed-'+suite+'.log')
            status,failures,error=execute(workspace,suite,log)
            baseline_logs[suite]={'log':log.relative_to(ROOT).as_posix(),'logSha256':sha256(log)}
            baseline[suite]=status==0 and not failures and not error
            if not baseline[suite]:gaps.append('fixed '+suite+' suite failed; controls cannot be interpreted')
        for item in manifests:
            record={'name':'known-broken '+('Part A ' if item['id'] in part_a else '')+item['id'],'behaviours':item['behaviours'],'passed':False,'control':item['id'],'manifest':item['manifest']}
            path=confined(workspace,item['file']);original=path.read_bytes()
            try:
                path.write_bytes(apply_control_patch(original,item))
                if not baseline.get(item['suite']):raise ValueError('fixed suite is not green')
                log=campaign/('control-'+item['id']+'.log')
                status,failures,error=execute(workspace,item['suite'],log,item)
                expected=item.get('failure_pattern','')
                named=[name for name in failures if not expected or re.search(expected,name)]
                record.update({'exit_code':status,'caught_by':named,'log':log.relative_to(ROOT).as_posix(),'logSha256':sha256(log),'error':error})
                record['passed']=bool(status and named and not error)
                if not record['passed']:gaps.append('Part A '+item['id']+' control survived or failed without its named assertion')
            except (ValueError,OSError,subprocess.TimeoutExpired) as exc:
                record['error']=str(exc);gaps.append('Part A '+item['id']+': '+str(exc))
            finally:path.write_bytes(original)
            results.append(record)
            print(record['name']+': '+('caught by '+', '.join(record.get('caught_by',[])) if record['passed'] else 'GAP'),flush=True)
    if runtime_inputs:
        try:
            current=[path for web in web_paths(workspace).values() for path in (workspace/'.test-results'/web).rglob('*') if path.is_file()]
            current += browser_runtime_files(workspace/'.test-results/playwright-browsers')
            current += [path for path in [workspace/'.test-results/server-verification.json',workspace/'.test-results/mutation-web-fixtures.json'] if path.is_file()]
            if capture_inputs(current)!=runtime_before:gaps.append('isolated runtime fixture or browser inventory changed during controls run')
        except (ValueError,OSError) as exc:gaps.append('isolated runtime input verification failed: '+str(exc))
    if installer_input:
        try:
            if capture_inputs([installer_input]) != installer_before:
                gaps.append('isolated installer fixture changed during controls run')
        except (ValueError,OSError) as exc:
            gaps.append('isolated installer fixture verification failed: '+str(exc))
    if before!=identity(ROOT,args.zip,include_tests=False):gaps.append('production source, DLL or archive changed during controls run')
    write_receipt(previous,{'passed':not gaps,'tests':results,'controls_total':total_controls,'controls_caught':sum(r['passed'] for r in results),'gaps':gaps,'consumed_inputs':consumed,'baseline':baseline,'baseline_logs':baseline_logs,'campaign':campaign.relative_to(ROOT).as_posix(),'environments':[{'runner':'isolated source with copied runtime inputs','bundle':workspace.relative_to(ROOT).as_posix(),'suites':list(baseline)}]},archive=args.zip)
    return 0 if not gaps else 1


if __name__=='__main__':raise SystemExit(main())
