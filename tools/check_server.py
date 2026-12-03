"""Measure all production C# code, run release integration checks, and reject stale results."""
from pathlib import Path
from release_evidence import coverage_gaps
from server_coverage import (ASSEMBLY, PLATFORMS, combine_coverlet, combined_tests, cobertura, measure,
                             normalize_coverlet, require_journal_permissions, require_platform_inputs)
import argparse,hashlib,json,os,re,subprocess,sys,tempfile,xml.etree.ElementTree as ET
parser = argparse.ArgumentParser(description=__doc__)
mode = parser.add_mutually_exclusive_group()
mode.add_argument('--collect-platform', action='store_true', help='run native tests and collect one input-bound coverage report')
mode.add_argument('--combine-platforms', action='store_true', help='verify and combine existing Windows and Linux coverage reports')
options = parser.parse_args()
platforms = {'win32': 'windows', 'linux': 'linux'}
if sys.platform not in platforms:
    parser.error('Server coverage requires Windows or Linux')
platform = platforms[sys.platform]
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'.test-results'
OUT.mkdir(exist_ok=True)
project=ROOT/'plugin/harness/Harness.csproj'
xunit_project=ROOT/'tests/server/Velvetfin.Tests.csproj'
plugin_project=ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
receipt=OUT/'server-verification.json'
receipt.unlink(missing_ok=True)
platform_receipt = OUT / f'server-platform-{platform}.json'
if not options.combine_platforms:
    platform_receipt.unlink(missing_ok=True)
    coverlet=ROOT/'tools/test-deps/dotnet'/('coverlet.exe' if os.name=='nt' else 'coverlet')
    version=json.loads((ROOT/'tools/test-deps/tools.json').read_text())['coverlet.console']
    if not coverlet.is_file():
        sys.exit('Install pinned coverage tool: dotnet tool install coverlet.console --tool-path tools/test-deps/dotnet --version '+version+' --add-source https://api.nuget.org/v3/index.json')
dll=ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll'
def run(command,log):
    result=subprocess.run([str(x) for x in command],cwd=ROOT,env=dict(os.environ,VELVETFIN_WEB_FIXTURE_ROOT=str(ROOT)),text=True,encoding='utf-8',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    (OUT/log).write_text(result.stdout,encoding='utf-8')
    if result.returncode:
        print('\n'.join(result.stdout.splitlines()[-30:]));sys.exit(result.returncode)
    return result.stdout

def server_input_hashes(root):
    files = []
    generated = {'bin', 'obj', '.test-results', '.artifacts', '__pycache__'}
    for directory in ('plugin/src', 'plugin/harness', 'tests/server'):
        files.extend(path for path in (root / directory).rglob('*')
                     if path.is_file() and not generated.intersection(path.relative_to(root).parts))
    files.extend(root / name for name in ('plugin/NuGet.config', 'package.json', 'package-lock.json'))
    files.extend(root / 'tools' / name for name in (
        'check_server.py', 'server_coverage.py', 'release_evidence.py', 'coverage-baseline.json', 'test-deps/tools.json',
        'focus_contrast_parity.cjs', 'focus_contrast_cases.cjs', 'settings_schema_parity.cjs', 'test_support.cjs',
        'test_assets.cjs', 'source-fixture.cjs', 'instrument.cjs', 'build-web.mjs',
        'test-deps/package.json', 'test-deps/package-lock.json',
    ))
    return {path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in sorted(files)}

def require_unchanged_server_inputs(root, original):
    current = server_input_hashes(root)
    changed = sorted(name for name in original.keys() | current.keys() if original.get(name) != current.get(name))
    if changed:
        raise ValueError('Server gate inputs changed during verification: ' + ', '.join(changed))

def xunit_names(trx):
    ns={'t':'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}
    if not trx.is_file():
        raise ValueError('Expected a complete passing xUnit test inventory')
    result=ET.parse(trx).getroot()
    summaries=result.findall('t:ResultSummary',ns)
    counters=result.findall('t:ResultSummary/t:Counters',ns)
    rows=result.findall('t:Results/t:UnitTestResult',ns)
    names=[row.get('testName') for row in rows]
    counts={'total':str(len(rows)), 'executed':str(len(rows)), 'passed':str(len(rows)), 'failed':'0'}
    if (not rows or result.tag!='{'+ns['t']+'}TestRun'
            or len(summaries)!=1 or summaries[0].get('outcome')!='Completed' or len(counters)!=1
            or any(counters[0].get(key)!=value for key,value in counts.items())
            or any(value!='0' for key,value in counters[0].attrib.items() if key not in counts)
            or any(row.get('outcome')!='Passed' for row in rows)
            or any(not name or not name.strip() for name in names) or len(set(names))!=len(names)):
        raise ValueError('Expected a complete passing xUnit test inventory')
    return sorted(names)

def official_web_files(root):
    files = ('index.html', 'main.jellyfin.bundle.js')
    directories = {
        version: '.test-results/rig-runtime-' + version + ('' if version == '12.2' else '/jellyfin') + '/jellyfin-web'
        for version in ('12.0', '12.1', '12.2', '12.3')
    }
    for optional in (
        '.test-results/rig-runtime-12.4-full/rig-runtime-12.4/jellyfin/jellyfin-web',
        '.test-results/jellyfin-12.4-download/extracted/jellyfin/jellyfin-web',
    ):
        if all((root / optional / file).is_file() for file in files):
            directories['12.4'] = optional
            break
    return {version: {f'{directory}/{file}' for file in files} for version, directory in directories.items()}

def web_fixture_records(covered_trx, plain_trx, root):
    namespace = {'t': 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}
    title = 'VF-0413 actual installed official web distribution passes compatibility guard'
    owner = ('Velvetfin.Tests.InstalledWebCompatibilityTests', 'InstalledDistributionServesBootAndIndex')
    expected = {f'{title}(version: "{version}")': ('WEB_124_FIXTURE' if version == '12.4' else 'WEB_FIXTURE', paths)
                for version, paths in official_web_files(root).items()}

    def from_run(trx):
        result = ET.parse(trx).getroot()
        definitions = result.findall('t:TestDefinitions/t:UnitTest', namespace)
        exercised = set()
        hashes = {}
        raw = []
        for row in result.findall('t:Results/t:UnitTestResult', namespace):
            name = row.get('testName', '')
            lines = [line for stdout in row.findall('t:Output/t:StdOut', namespace)
                     for line in (stdout.text or '').splitlines()
                     if line.lstrip().startswith(('WEB_FIXTURE', 'WEB_124_FIXTURE'))]
            if name not in expected:
                if lines or name.startswith(title):
                    raise ValueError('Unexpected web fixture result or output: ' + name)
                continue
            test_id = row.get('testId')
            methods = [method for definition in definitions if test_id and definition.get('id') == test_id
                       for method in definition.findall('t:TestMethod', namespace)]
            if (name in exercised or row.get('outcome') != 'Passed' or len(methods) != 1
                    or (methods[0].get('className'), methods[0].get('name')) != owner):
                raise ValueError('Invalid passing web fixture result: ' + name)

            prefix, paths = expected[name]
            pair = {}
            for line in lines:
                match = re.fullmatch(r'(WEB_FIXTURE|WEB_124_FIXTURE) ([^\t\r\n]+)\t([a-f0-9]{64})', line)
                if match is None or match[1] != prefix or match[2] not in paths or match[2] in pair:
                    raise ValueError('Invalid or duplicate web fixture hash: ' + name)
                pair[match[2]] = match[3]
            if set(pair) != paths or len(set(pair.values())) != len(paths):
                raise ValueError('Missing distinct web fixture hashes: ' + name)
            hashes.update(pair)
            raw.extend(lines)
            exercised.add(name)

        if exercised != set(expected):
            raise ValueError('Missing passing web distribution results: ' + ', '.join(sorted(set(expected) - exercised)))
        return hashes, raw

    covered, _ = from_run(covered_trx)
    plain, raw = from_run(plain_trx)
    if covered != plain:
        raise ValueError('Coverlet and Release consumed different web fixture bytes')
    for relative, digest in plain.items():
        fixture = (root / relative).resolve()
        if not fixture.is_relative_to(root.resolve()) or not fixture.is_file():
            raise ValueError('Actual web fixture is missing or escaped the test workspace: ' + relative)
        contents = fixture.read_bytes()
        if not contents or hashlib.sha256(contents).hexdigest() != digest:
            raise ValueError('Actual web fixture bytes changed during the server gate: ' + relative)
    return plain, raw

def publish_json(path, data):
    with tempfile.TemporaryDirectory(prefix='server-report-', dir=path.parent) as temporary:
        staged = Path(temporary) / path.name
        staged.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
        staged.replace(path)

def enforce_coverage_ceiling(summary, ceilings):
    failures = coverage_gaps(summary, ceilings, ('lines', 'branches', 'methods'), 'C#')
    if failures:
        sys.exit('\n'.join(failures))
    for metric, counts in summary.items():
        counts['pct'] = 100 * counts['covered'] / counts['total']
        uncovered = counts['total'] - counts['covered']
        if uncovered < ceilings[metric]:
            print(f'Provisional C# coverage ceiling reduction: {metric} {ceilings[metric]} -> {uncovered}')

def combine_platform_reports():
    report_paths = {host: OUT / f'server-platform-{host}.json' for host in PLATFORMS}
    for host, path in report_paths.items():
        if not path.is_file():
            raise ValueError(f'Missing {host} server coverage. Run --collect-platform on that platform.')
    inputs = server_input_hashes(ROOT)
    for paths in official_web_files(ROOT).values():
        inputs.update({path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in paths})
    version = ET.parse(plugin_project).findtext('.//Version')
    observations, bindings = {}, {}
    for host, path in report_paths.items():
        content = path.read_bytes()
        observed = json.loads(content)
        require_platform_inputs(observed, host, inputs, version)
        relative = path.relative_to(ROOT).as_posix()
        bindings[host] = {'report': relative, 'sha256': hashlib.sha256(content).hexdigest(),
                          'assemblySha256': observed['assemblySha256']}
        observations[host] = observed

    windows, linux = (observations[host] for host in PLATFORMS)
    tests = combined_tests(windows['tests'], linux['tests'])
    combined = combine_coverlet(windows['coverage'], linux['coverage'])
    summary = measure(combined)
    ceilings = json.loads((ROOT / 'tools/coverage-baseline.json').read_text())['server']
    enforce_coverage_ceiling(summary, ceilings)
    assembly_sha256 = bindings[platform]['assemblySha256']
    if dll.is_file() and hashlib.sha256(dll.read_bytes()).hexdigest() != assembly_sha256:
        raise ValueError('Local Release DLL differs from the tested ' + platform + ' assembly')
    hashes = inputs | {binding['report']: binding['sha256'] for binding in bindings.values()}
    publish_json(OUT / 'server-coverage-summary.json', summary)
    publish_json(OUT / 'server-coverage.json', {ASSEMBLY: combined})
    (OUT / 'server-coverage.cobertura.xml').write_bytes(cobertura(combined, summary))
    publish_json(receipt, {'passed': True, 'tests': tests, 'coverage': summary, 'hashes': hashes,
                           'assemblyVersion': version, 'assemblySha256': assembly_sha256,
                           'assemblyPlatform': platform, 'platformCoverage': bindings})
    print(f'Combined Windows and Linux server coverage from {len(tests)} distinct passing checks')

if options.combine_platforms:
    try:
        combine_platform_reports()
    except (OSError, ValueError) as error:
        sys.exit(str(error))
    sys.exit(0)

input_hashes = server_input_hashes(ROOT)
analyzer_settings = json.loads(run([
    'dotnet', 'msbuild', plugin_project, '-nologo', '-p:Configuration=Release',
    '-getProperty:AnalysisLevel,EnforceCodeStyleInBuild,TreatWarningsAsErrors,GenerateDocumentationFile,CopyDocumentationFileToOutputDirectory',
    '-getItem:PackageReference',
], 'server-analyzer-settings.log'))
assert analyzer_settings['Properties'] == {
    'AnalysisLevel': 'latest-all',
    'EnforceCodeStyleInBuild': 'true',
    'TreatWarningsAsErrors': 'true',
    'GenerateDocumentationFile': 'true',
    'CopyDocumentationFileToOutputDirectory': 'false',
}, \
    'Release must enforce SDK, code-style and comment analysis and keep generated documentation out of the shipping folder'

analyzer_names = {'StyleCop.Analyzers', 'SonarAnalyzer.CSharp'}
analyzers = [reference for reference in analyzer_settings['Items']['PackageReference']
             if reference['Identity'] in analyzer_names]
assert len(analyzers) == len(analyzer_names) and {reference['Identity'] for reference in analyzers} == analyzer_names, \
    'The normal Velvetfin Release build must run StyleCop and Sonar'
assert all(re.fullmatch(r'[0-9]+(?:\.[0-9]+){2,3}', reference.get('Version', ''))
           and reference.get('PrivateAssets') == 'all'
           and set(reference.get('IncludeAssets', '').split(';')) == {'analyzers', 'build', 'buildTransitive'}
           for reference in analyzers), 'Development analyzers must be pinned and private to the build'

with tempfile.TemporaryDirectory(prefix='server-gate-',dir=OUT) as temporary:
    scratch=Path(temporary)
    xunit_target=scratch/'xunit'
    run(['dotnet','build',xunit_project,'-c','Release','-p:DebugType=portable','-o',xunit_target,'-v','q'],
        'server-xunit-coverage-build.log')
    xunit_dll=xunit_target/'Velvetfin.Tests.dll'
    production=['--include','[Jellyfin.Plugin.Velvetfin]*','--include-test-assembly']
    covered_trx=scratch/'covered.trx'
    logger=f'trx;LogFileName={covered_trx.name}'
    run([coverlet,xunit_dll,'--target','dotnet',
         '--targetargs',f'vstest "{xunit_dll}" "--logger:{logger}" "--ResultsDirectory:{scratch}"',
         '--format','json','--format','cobertura','--output',scratch/'server-coverage',*production],'server-coverage.log')
    covered_names=xunit_names(covered_trx)
    require_journal_permissions(covered_trx, platform)
    reports={name:(scratch/name).read_bytes() for name in ('server-coverage.json','server-coverage.cobertura.xml')}

    # Coverage builds are isolated. Recheck the assembly consumed by packaging.
    run(['dotnet','build',project,'-c','Release','-v','q'],'server-probe-build.log')
    tested_dll=dll.read_bytes()
    probe=project.parent/'bin/Release/net10.0/Harness.dll'
    plain_xunit=scratch/'plain-xunit'
    run(['dotnet','build',xunit_project,'-c','Release','-o',plain_xunit,'-v','q'],'server-xunit-build.log')
    assert all(path.read_bytes()==tested_dll for path in (probe.with_name(dll.name),plain_xunit/dll.name)), \
        'xUnit or the server probe used a different normal Release DLL than packaging'
    plain_trx=scratch/'plain.trx'
    run(['dotnet','vstest',plain_xunit/xunit_dll.name,'--logger:trx;LogFileName='+plain_trx.name,'--ResultsDirectory:'+str(scratch)],'server-xunit-tests.log')
    fact_names=xunit_names(plain_trx)
    require_journal_permissions(plain_trx, platform)
    assert fact_names==covered_names,'Coverlet and Release xUnit inventories differ'
    web_fixtures, web_fixture_lines = web_fixture_records(covered_trx, plain_trx, ROOT)
    with (OUT/'server-xunit-tests.log').open('a', encoding='utf-8') as log:
        log.write('\n'.join(web_fixture_lines) + '\n')
    schema_file=scratch/'settings-schema.json'
    output=run(['dotnet',probe,'--settings-schema',schema_file],'server-tests.log')
    parity=run(['node','tools/focus_contrast_parity.cjs','--no-build','--authoritative'],'server-focus-contrast.log')
    schema=run(['node','tools/settings_schema_parity.cjs',schema_file,'--authoritative'],'server-settings-schema.log').strip()

require_unchanged_server_inputs(ROOT, input_hashes)
coverage=ET.fromstring(reports['server-coverage.cobertura.xml'])
raw=json.loads(reports['server-coverage.json'])
normalized = normalize_coverlet(raw, ROOT, input_hashes)
summary = measure(normalized)
for metric in ('lines', 'branches'):
    assert summary[metric] == {
        'covered': int(coverage.attrib[metric + '-covered']),
        'total': int(coverage.attrib[metric + '-valid']),
    }, 'Coverlet JSON and Cobertura disagree on ' + metric

hashes=input_hashes | web_fixtures
assert dll.read_bytes()==tested_dll,'Release DLL changed after the server gate ran'
# Remove the precise generated PDB left by older coverage workflows; it is not distributed.
dll.with_suffix('.pdb').unlink(missing_ok=True)
tests=[{'name':name,'passed':True,'behaviours':sorted(set(re.findall(r'\bVF-\d{4}\b',name)))} for name in fact_names]
parity_checks=[line for line in parity.splitlines() if line.startswith('C-02: ')]
assert len(parity_checks)==2,'Both focus-token parity groups must run'
tests.extend({'name':name,'passed':True,'behaviours':[]} for name in parity_checks)
tests.append({'name':schema,'passed':True,'behaviours':[]})
with (OUT/'server-tests.log').open('a',encoding='utf-8') as log:
    log.write(''.join('PASS '+name+'\n' for name in fact_names))
assembly_version = re.search(r'^plugin: .* version=([0-9.]+)', output, re.M).group(1)
assembly_sha256 = hashlib.sha256(tested_dll).hexdigest()
publish_json(platform_receipt, {
    'schema': 1, 'platform': platform, 'tests': tests, 'hashes': hashes,
    'assemblyVersion': assembly_version, 'assemblySha256': assembly_sha256,
    'coverage': normalized,
})
print(f'Collected {platform} coverage with {len(tests)} passing server checks')
if not options.collect_platform:
    try:
        combine_platform_reports()
    except (OSError, ValueError) as error:
        sys.exit(str(error))
