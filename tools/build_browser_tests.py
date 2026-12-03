"""Build the self-running, offline native-season browser regression fixture."""
from pathlib import Path
import argparse, re, shutil, subprocess, zipfile, json, hashlib
ROOT=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output',type=Path,default=ROOT/'.test-results/browser',help='Isolated generated fixture directory under .test-results')
args=parser.parse_args()
OUT=args.output.resolve()
if not OUT.is_relative_to((ROOT/'.test-results').resolve()):
    parser.error('--output must stay under this repository .test-results directory')
sources={name:ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin/Assets'/name for name in ['boot.js','customize.js','details.js','repairs.js','browse.js','services.js','preview.js','sidebar.js','velvetfin.js','home.css','theme-core.css','browse.css','customize.css','sidebar.css','details.css']}
ASSETS=ROOT/'plugin/src/Jellyfin.Plugin.Velvetfin/Assets'
FIXTURES=ROOT/'tools/fixtures/jellyfin'
browser_inputs=['season-setup.js','episode-setup.js','image-setup.js','customize-setup.js','customize.html','native-scrollers.js','matrix.html','home-startup.html','home-startup-setup.js','backdrop.svg']
def snapshot_inputs():
    # Freeze every source consumed below before copying or transforming any of
    # it. Re-discover the fixture inventory on each call to detect additions.
    inputs=list(sources.values())+[
        ROOT/'tools/browser'/name for name in browser_inputs]+[p for p in FIXTURES.glob('*') if p.is_file()]+[
        ROOT/'tools/native_dispatch.cjs',ROOT/'tools/browser/startup-baseline.cjs',ROOT/'tools/source-fixture.cjs',Path(__file__),ROOT/'package.json',ROOT/'package-lock.json',ROOT/'tools/package.json',
        ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json',
        ROOT/'tools/test-deps/node_modules/webcomponents.js/webcomponents-lite.min.js',ROOT/'tools/test-deps/node_modules/webcomponents.js/package.json']
    return {p.relative_to(ROOT).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(set(inputs))}
inputs_before=snapshot_inputs()
OUT.mkdir(parents=True,exist_ok=True)
for name in ['theme-core.css','browse.css','customize.css','sidebar.css','details.css','home.css']:
    shutil.copy2(sources[name],OUT/name)
shutil.copy2(sources['boot.js'],OUT/'boot.js')
shutil.copy2(sources['customize.js'],OUT/'customize.js')
shutil.copy2(sources['details.js'],OUT/'details.js')
shutil.copy2(sources['repairs.js'],OUT/'repairs.js')
shutil.copy2(sources['browse.js'],OUT/'browse.js')
shutil.copy2(sources['services.js'],OUT/'services.js')
shutil.copy2(sources['preview.js'],OUT/'preview.js')
shutil.copy2(sources['sidebar.js'],OUT/'sidebar.js')
shutil.copy2(FIXTURES/'card.css',OUT/'card.css')
shutil.copy2(FIXTURES/'listview.css',OUT/'listview.css')
shutil.copy2(ROOT/'tools/browser/backdrop.svg',OUT/'backdrop.svg')
# Jellyfin's native scroller imports this exact V0 compatibility layer.
shutil.copy2(ROOT/'tools/test-deps/node_modules/webcomponents.js/webcomponents-lite.min.js',OUT/'webcomponents-lite.min.js')
shutil.copy2(ROOT/'tools/test-deps/node_modules/webcomponents.js/package.json',OUT/'webcomponents-package.json')
native=(FIXTURES/'details.html').read_text(encoding='utf-8')
native=re.sub(r'\$\{(.*?)\}',lambda m:m[1],native)
css=(FIXTURES/'details.scss').read_text(encoding='utf-8')
while match:=re.search(r'@mixin\s+[^\{]+\{',css):
    end=match.end();depth=1
    while depth:
        depth+=(css[end]=='{')-(css[end]=='}');end+=1
    css=css[:match.start()]+css[end:]
css=re.sub(r'^\s*(?:@use|@include|//).*$', '',css,flags=re.M)
(OUT/'native.css').write_text(css,encoding='utf-8')
source=sources['velvetfin.js'].read_text(encoding='utf-8')
def inject_runtime(value):
    return subprocess.check_output(['node',str(ROOT/'tools/source-fixture.cjs'),'inject',
        '    window.testVelvetfin={Details,Prefs,Pop,LibraryHover,TrackSelects,Customize};\n'],input=value,cwd=ROOT,text=True,encoding='utf-8')
js=inject_runtime(source)
(OUT/'velvetfin.js').write_text(js,encoding='utf-8',newline='\n')
# Negative control: 1.2.0.18 cleaned up the home but only reloaded preferences.
startup_baseline=subprocess.check_output(['node',str(ROOT/'tools/browser/startup-baseline.cjs')],input=source,cwd=ROOT,text=True,encoding='utf-8')
(OUT/'home-startup-baseline.js').write_text(inject_runtime(startup_baseline),encoding='utf-8')
old=(FIXTURES/'customize-placement-1.2.0.16.js').read_text(encoding='utf-8').split('window.testVelvetfin.Customize.ensureButton = ',1)[1].strip().removesuffix(';')
baseline=subprocess.check_output(['node',str(ROOT/'tools/source-fixture.cjs'),'customize-baseline',old],input=source,cwd=ROOT,text=True,encoding='utf-8')
(OUT/'customize-baseline.js').write_text(inject_runtime(baseline),encoding='utf-8')
(OUT/'native-dispatch.js').write_text(subprocess.check_output(['node','-e',"process.stdout.write(require('./tools/native_dispatch.cjs').browserBundle())"],cwd=ROOT,text=True,encoding='utf-8'),encoding='utf-8')
for name in browser_inputs:
    shutil.copy2(ROOT/'tools/browser'/name,OUT/name)
(OUT/'home-startup-baseline.html').write_text((OUT/'home-startup.html').read_text(encoding='utf-8').replace('src="velvetfin.js"','src="home-startup-baseline.js"'),encoding='utf-8')
customize=(OUT/'customize.html').read_text(encoding='utf-8').replace('__LEGACY_HEADER__',(FIXTURES/'header-legacy.html').read_text(encoding='utf-8')).replace('__MODERN_HEADER_JSON__',json.dumps((FIXTURES/'header-modern.html').read_text(encoding='utf-8')))
(OUT/'customize.html').write_text(customize,encoding='utf-8')
(OUT/'customize-baseline.html').write_text(customize.replace('src="velvetfin.js"','src="customize-baseline.js"'),encoding='utf-8')
details_link='<link id="velvetfin-details" rel="stylesheet" href="details.css">'
page='''<!doctype html><html class="layout-desktop" dir="ltr"><meta charset="utf-8"><title>Velvetfin native season regression</title>
<script>const q=new URLSearchParams(location.search);document.documentElement.className='layout-'+(q.get('layout')||'desktop');if(q.get('dir'))document.documentElement.dir=q.get('dir');</script>
<link rel="stylesheet" href="native.css"><link rel="stylesheet" href="card.css"><link rel="stylesheet" href="listview.css"><link id="velvetfin-theme" rel="stylesheet" href="theme-core.css">__DETAILS_LINK__<link rel="stylesheet" href="home.css">
<style>
:root{--mq-bg-rgb:11 12 15;--mq-raised-rgb:27 28 34;--mq-text-rgb:245 245 247;--mq-dim-rgb:152 153 162;--mq-radius:14px;--mq-hero-height:72vh;--mq-side:3.3vw;--mq-card-titles-idle:1}
body{margin:0;background:#0b0c0f;color:#eee;font:16px system-ui}.hide,[hidden]{display:none!important}.padded-left{padding-left:3.3%}.padded-right{padding-right:3.3%}button,a{color:inherit}
.material-icons{display:inline-block;font-size:18px}.listItemButton{background:#333;border:0;border-radius:50%;min-width:32px;min-height:32px;cursor:pointer}.listItemImageButton{border:0;border-radius:50%;cursor:pointer}
.listItemBodyText{font:inherit}.secondary{color:#aaa}.previewNav{position:relative;padding:1rem 3.3%;z-index:100;background:#15181c}#testResult{color:#95e3b1}.verticalSection{margin-top:1.5rem}
.cardImageContainer{background-position:center;background-size:cover}.backgroundContainer{position:fixed;inset:0}
</style><script id="velvetfin-config" type="application/json">{"theme":true,"home":false}</script>
<div class="previewNav"><strong>Native season layout regression</strong> <span id="testResult">Running…</span></div><div class="backgroundContainer"></div>__NATIVE__
<script>window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getJSON:async()=>({CustomPrefs:{}}),getUrl:()=> 'backdrop.svg'};</script>
<script src="webcomponents-lite.min.js"></script><script src="native-dispatch.js"></script><script src="native-scrollers.js"></script><script src="details.js"></script><script src="repairs.js"></script><script src="browse.js"></script><script src="services.js"></script><script src="preview.js"></script><script src="velvetfin.js"></script><script src="season-setup.js"></script></html>'''
(OUT/'season.html').write_text(page.replace('__DETAILS_LINK__',details_link).replace('__NATIVE__',native),encoding='utf-8')
shutil.copy2(FIXTURES/'image-loader.css',OUT/'image-loader.css')
template=(FIXTURES/'episode-card.html').read_text(encoding='utf-8')
episode_page=page.replace('__DETAILS_LINK__',details_link).replace('season-setup.js','episode-setup.js').replace('Native season layout regression','Modern episode page regression').replace('__NATIVE__',native)
episode_page=episode_page.replace('<script src="episode-setup.js">','<script>const nativeEpisodeCardTemplate='+json.dumps(template)+'</script><script src="episode-setup.js">')
(OUT/'episode.html').write_text(episode_page,encoding='utf-8')
(OUT/'image.html').write_text(page.replace('__DETAILS_LINK__',details_link).replace('__NATIVE__','').replace('season-setup.js','image-setup.js').replace('<link rel="stylesheet" href="native.css">','<link rel="stylesheet" href="image-loader.css">'),encoding='utf-8')
shutil.copy2(FIXTURES/'velvetfin-season-regression-1.2.0.11.css',OUT/'baseline-1.2.0.11.css')
(OUT/'season-baseline.html').write_text(page.replace('__DETAILS_LINK__','').replace('__NATIVE__',native).replace('href="theme-core.css"','href="baseline-1.2.0.11.css"').replace('<link rel="stylesheet" href="home.css">',''),encoding='utf-8')  # keep current layout rules out of the historical control
print(OUT/'matrix.html')
inputs_after=snapshot_inputs()
changed=sorted(name for name in inputs_before.keys()|inputs_after.keys() if inputs_before.get(name)!=inputs_after.get(name))
if changed:raise ValueError('Browser fixture inputs changed during generation: '+', '.join(changed))
# Publish the hashes from before consumption, never later replacement bytes.
(OUT/'manifest.json').write_text(json.dumps(inputs_before,indent=2)+'\n',encoding='utf-8')
