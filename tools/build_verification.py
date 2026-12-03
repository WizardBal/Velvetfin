"""Bundle the measured release evidence and a local review page."""
from pathlib import Path
import hashlib,html,json,re,zipfile
from release_evidence import unit_gate_snapshot,validate_current_unit_inputs,validate_hashes,read_browser_receipt
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'.test-results'
DELIVER=ROOT/'deliver'
with unit_gate_snapshot(ROOT):
    version=re.search(r'<Version>([^<]+)</Version>',(ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj').read_text(encoding='utf-8'))[1]
    unit=json.loads((OUT/'unit-verification.json').read_text(encoding='utf-8'))
    unit_errors=validate_current_unit_inputs(unit,ROOT)+validate_hashes(unit,ROOT,'unit')
    if unit_errors:raise ValueError('Stale unit verification: '+'; '.join(unit_errors))
    server=json.loads((OUT/'server-verification.json').read_text(encoding='utf-8'))
    browser,browser_raw=read_browser_receipt(OUT/'browser-verification.json',with_bytes=True)
    installer=json.loads((OUT/'installer-verification.json').read_text(encoding='utf-8'))
    binding=json.loads((OUT/'binding-verification.json').read_text(encoding='utf-8'))
    packaging=json.loads((OUT/'packaging-verification.json').read_text(encoding='utf-8'))
    assert all(r['passed'] for r in [unit,server,browser,installer,binding,packaging])
    unit_count=sum(test['passed'] is True for test in unit['tests'])
    installer_count=sum(test['passed'] is True for test in installer['tests'])
    packaging_count=sum(test['passed'] is True for test in packaging['tests'])
    versions=binding['versions']
    if not versions or any(passed is not True or not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version)
                           for version, passed in versions.items()):
        raise ValueError('Expected passing Jellyfin assembly binding results')
    bound_versions=sorted(versions,key=lambda version:tuple(map(int,version.split('.'))))
    server_rows=[]
    for metric, label in (('lines','Lines'),('branches','Branches'),('methods','Methods')):
        measure=server['coverage'][metric]
        covered,total=measure['covered'],measure['total']
        server_rows.append(f'<tr><td>{label}</td><td>{covered} / {total}</td><td>{100*covered/total:.2f}%</td></tr>')
    coverage_zip=DELIVER/f'Velvetfin-{version}-verification.zip'
    report_files=(
        'coverage-full-summary.json','server-coverage-summary.json','server-coverage.cobertura.xml',
        'unit-tests.log','server-tests.log','unit-verification.json','server-verification.json',
        'browser-verification.json','installer-verification.json','binding-verification.json','packaging-verification.json',
        *(f'binding-{bound}.log' for bound in bound_versions),
    )
    with zipfile.ZipFile(coverage_zip,'w',zipfile.ZIP_DEFLATED) as archive:
        for file in (OUT/'coverage-full').rglob('*'):
            if file.is_file():archive.write(file,'javascript/'+file.relative_to(OUT/'coverage-full').as_posix())
        for name in report_files:
            if name=='browser-verification.json':archive.writestr(name,browser_raw)
            else:archive.write(OUT/name,name)
        archive.writestr(browser['finalization']['receipt'],browser_raw)
    package=DELIVER/f'Velvetfin-{version}.zip'
    sha=hashlib.sha256(package.read_bytes()).hexdigest()
    rows=''.join('<tr><td>'+html.escape(file.split('/')[-1])+'</td>'+''.join('<td>'+str(metrics[key]['pct'])+'%</td>' for key in ['statements','branches','functions','lines'])+'</tr>' for file,metrics in unit['coverage']['files'].items())
    browser_status=next(s for s in browser['results'] if s.startswith('PASS:'))
    preview=DELIVER/f'Velvetfin-{version}-feeds-preview.png'
    preview_html=f'<img alt="Customize Feeds local test preview" src="{preview.name}">' if preview.exists() else ''
    customize_preview=DELIVER/f'Velvetfin-{version}-customize-preview.png'
    if customize_preview.exists():preview_html=f'<p>Local test preview: Customize → Home.</p><img alt="Personal featured-title choice in Customize" src="{customize_preview.name}">'+preview_html
    startup_preview=DELIVER/f'Velvetfin-{version}-startup-preview.png'
    if startup_preview.exists():preview_html=f'<img alt="Home and movie feed after signing back in on the local fixture" src="{startup_preview.name}">'+preview_html
    header_preview=DELIVER/f'Velvetfin-{version}-header-preview.png'
    if header_preview.exists():preview_html=f'<p>Local regression preview using sanitized native header DOM.</p><img alt="Customize visible in the active header" src="{header_preview.name}">'+preview_html
    page=f'''<!doctype html><meta charset="utf-8"><title>Velvetfin {version} verification</title>
    <style>body{{margin:0;background:#0d1017;color:#e5e9f2;font:16px/1.6 system-ui}}main{{max-width:1000px;margin:3rem auto;padding:0 1.5rem}}a{{color:#8cbaff}}h1{{line-height:1.2}}.pass{{color:#89e7b2}}.box{{background:#191f2b;padding:1.4rem;border-radius:14px;margin:1rem 0}}table{{width:100%;border-collapse:collapse}}th,td{{text-align:left;padding:.6rem;border-bottom:1px solid #344052}}code{{overflow-wrap:anywhere}}img{{width:100%;border-radius:12px}}small{{color:#b8c0d0}}</style>
    <main><h1>Velvetfin {version} local test results</h1>
    <p><a href="Velvetfin-{version}.zip">Install ZIP</a> · <a href="Velvetfin-source-{version}.zip">Source ZIP</a> · <a href="Velvetfin-{version}-verification.zip">Verification bundle</a></p>
    <section class="box"><h2>{unit_count} passing JavaScript tests</h2><table><tr><th>Production source</th><th>Statements</th><th>Branches</th><th>Functions</th><th>Lines</th></tr>{rows}</table><p><a href="../.test-results/coverage-full/index.html">Open detailed source coverage</a></p></section>
    <section class="box"><h2>C# production coverage</h2><table><tr><th>Code</th><th>Covered / total</th><th>Coverage</th></tr>{''.join(server_rows)}</table><p>The named tests also passed against the normal Release assembly.</p></section>
    <section class="box"><h2>Browser, installer and assembly checks</h2><p>{html.escape(browser_status)}</p><p>{installer_count} Bash installer integration tests and {packaging_count} packaging checks passed. The Release DLL resolved and JIT-compiled against Jellyfin {', '.join(bound_versions)}.</p></section>
    <p><small>Install ZIP SHA-256<br><code>{sha}</code></small></p>
    {preview_html}</main>'''
    target=DELIVER/f'Velvetfin-{version}-verification.html'
    target.write_text(page,encoding='utf-8')
    print(target)
    print(coverage_zip)
