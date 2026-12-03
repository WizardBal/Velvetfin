'use strict';
// One selection implementation owns gate capture and every live evidence reader.
const fs=require('node:fs'),path=require('node:path');
const fixed=require('./unit-inputs.json');
function discoverTestFiles(directory){
 return fs.readdirSync(directory,{withFileTypes:true})
  .filter(entry=>entry.isFile()&&/^check_.*\.cjs$/.test(entry.name)&&entry.name!=='check_all.cjs')
  .map(entry=>path.join(directory,entry.name)).sort();
}
function discoverTests(root){
 const unit=path.join(root,'tests/unit'),tools=path.join(root,'tools');
 return [...discoverTestFiles(tools),...(fs.existsSync(unit)?discoverTestFiles(unit):[])].sort();
}
function collectInputs(root,tests){
 root=path.resolve(root);const __dirname=path.join(root,'tools');
const suites=tests??discoverTests(root);
const testFiles=()=>suites;
const walk=directory=>fs.existsSync(directory)?fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(path.join(directory,entry.name)):[path.join(directory,entry.name)]):[];
// Tests also launch Python and load helpers through computed paths. Bind the
// maintained tools tree conservatively instead of guessing its import closure.
// Installed dependencies retain their explicit pins below; never traverse their
// package/cache trees or build/report output as part of source discovery.
const excluded=new Set(['test-deps','node_modules','__pycache__','.git','.test-results','.artifacts','bin','obj','stage','dotnet-tools']);
const maintained=directory=>fs.existsSync(directory)?fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
 if(excluded.has(entry.name))return [];
 const file=path.join(directory,entry.name);
 if(entry.isSymbolicLink())throw Error('Unit tools input cannot be a symbolic link: '+file);
 return entry.isDirectory()?maintained(file):[file];
}):[];
// These tests execute real fixture-tool modules as well as production code.
// Bind their actual local imports; a later helper edit cannot reuse old results.
const toolImports=()=>{
 const names=new Set(testFiles().map(file=>path.basename(file))),modules=new Set();
 const search=names.has('check_f14_search_gate.cjs')?require('./browser/f14-search-inputs.cjs'):null;
 const adminWeb=names.has('check_admin_look.cjs')?path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web'):null;
 const directories=search?[search.nativeRuntime,...search.browserPackages].map(name=>path.join(root,name)):[];
 if(adminWeb)directories.push(adminWeb);
 if(directories.length)require('./test_preflight.cjs').requireDirectories(root,directories);
 const searchInputs=search?search.inputFiles(root):[];
 if(names.has('check_j01_observer.cjs'))for(const name of ['j01-observer.js','j01-observer-browser-test.js','j01-settled.js','playwright.js'])modules.add(name);
 if(names.has('check_a11y_classification.cjs'))for(const name of ['audit.js','playwright.js'])modules.add(name);
 if(names.has('check_hidden_library_journey.cjs'))for(const name of ['hidden-library-journey.js','run.js','playwright.js','journeys.json'])modules.add(name);
 if(names.has('check_j08_rows.cjs'))for(const name of ['j08-rows.js','lazy-settlement.js','playwright.js','touch-continue-wait.js'])modules.add(name);
 if(names.has('check_metrics_capture.cjs'))for(const name of ['metrics.js','performance-capture.js','performance-completion.js'])modules.add(name);
 if(names.has('check_performance_instrumentation_mode.cjs'))for(const name of ['metrics.js','playwright.js','cdp.js'])modules.add(name);
 if(names.has('check_performance_snapshot_pending.cjs'))modules.add('metrics.js');
 if(names.has('check_lazy_settlement.cjs')||names.has('check_lazy_settlement_generations.cjs'))modules.add('lazy-settlement.js');
 if(names.has('check_lazy_settlement.cjs'))for(const name of ['journeys-extra.js','run.js','playwright.js','metrics.js','journeys.json'])modules.add(name);
 if(names.has('check_performance_provenance.cjs'))for(const name of ['metrics.js','performance-capture.js','performance-ownership.js','performance-completion.js','playwright.js','native-body.js','cdp.js','firefox-offline-prefs.json','firefox-offline-policies.json'])modules.add(name);
 if(names.has('check_performance_ownership.cjs'))for(const name of ['performance-ownership.js','performance-completion.js'])modules.add(name);
 if(names.has('check_fault_proxy.cjs'))for(const name of ['fault-proxy.js','endpoint-corpus.js','playwright.js','run.js','journeys.json','native-warning-allowlist.json','metrics.js'])modules.add(name);
 if(names.has('check_endpoint_auto_recovery.cjs'))for(const name of ['endpoint-auto-recovery.js','endpoint-auto-recovery.test.js','endpoint-corpus.js','lifecycle.js','j08-rows.js','lazy-settlement.js'])modules.add(name);
 if(names.has('check_fault_proxy.cjs'))modules.add('native-session.js');
 if(names.has('check_fault_proxy.cjs'))for(const name of ['fault-body-observer.js','availability-faults.js','availability-websocket.js','websocket-wire.js','native-body.js'])modules.add(name);
 if(names.has('check_session_diagnostics.cjs'))for(const name of ['session-diagnostics.js','native-session.js','native-warning-allowlist.json','program.js'])modules.add(name);
 if(names.has('check_session_diagnostics.cjs'))for(const name of ['native-auth-transition.js','native-auth-audit.js','native-probe-auth.js'])modules.add(name);
 if(names.has('check_native_auth_transition.cjs'))for(const name of ['native-auth-transition.js','native-auth-audit.js'])modules.add(name);
 if(names.has('check_native_auth_refresh.cjs'))for(const name of ['native-auth-transition.js','native-auth-audit.js','native-auth-observer.js','native-auth-observer-header.test.js','native-auth-refresh-integration.test.js'])modules.add(name);
 if(names.has('check_j12_account_phases.cjs'))modules.add('j12-account-phases.js');
 if(names.has('check_j19_account_phases.cjs'))modules.add('j19-account-phases.js');
 if(names.has('check_j28_theme_scope.cjs'))modules.add('j28-theme-scope.js');
 if(names.has('check_upgrade_user_recovery.cjs'))modules.add('native-probe-auth.js');
 if(names.has('check_lifecycle_document.cjs'))for(const name of ['lifecycle.js','metrics.js','playwright.js','cdp.js'])modules.add(name);
 if(names.has('check_fault_bursts.cjs'))for(const name of ['faults.js','program.js','native-body.js'])modules.add(name);
 if(names.has('check_sequence_settlement.cjs'))for(const name of ['sequence-settlement.js','native-body.js','playwright.js','program.js','fuzz-state.js'])modules.add(name);
 if(names.has('check_owned_restart_diagnostics.cjs'))for(const name of ['availability-faults.js','availability-websocket.js','session-diagnostics.js'])modules.add(name);
 if(names.has('check_upgrade_user_recovery.cjs'))modules.add('upgrade-user-recovery.js');
 if(names.has('check_native_startup_context.cjs')||modules.has('native-session.js')||modules.has('session-diagnostics.js'))for(const name of ['native-startup-context.js','native-startup-replacement.js','native-session.js','session-diagnostics.js'])modules.add(name);
 const files=[...modules].map(name=>path.join(root,'plugin/tools/rig/e2e',name));
 files.push(...searchInputs.map(name=>path.join(root,name)));
 if(names.has('check_sequence_settlement.cjs')){
  const web=path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web');
  files.push(...[
   'main.jellyfin.bundle.js','node_modules.@jellyfin.sdk.bundle.js',
   'session-login-index-html.748f2ea433c30fd200a8.chunk.js','session-login.6addd55f3321bb7b4f28.chunk.js',
   '4113.d72f956477d42e4f9e3f.chunk.js','47472.73de9f0f9c4dd7c901a4.chunk.js'
  ].map(name=>path.join(web,name)));
 }
 if(['check_source_fixture.cjs','check_boot_home_readiness.cjs','check_focus_contrast.cjs',
  'check_theme_actor_isolation.cjs','check_theme_gate_equivalence.cjs'].some(name=>names.has(name))){
  files.push(...['esbuild/package.json','esbuild/lib/main.js'].map(name=>path.join(root,'node_modules',name)));
 }
 if(names.has('check_theme_gate_equivalence.cjs')){
  files.push(...['@babel/parser/lib/index.js','@babel/parser/package.json','@babel/traverse/lib/index.js','@babel/traverse/package.json','playwright/index.js','playwright-core/index.js','playwright-core/package.json','playwright-core/browsers.json','playwright-core/lib/bootstrap.js','playwright-core/lib/coreBundle.js','playwright-core/lib/utilsBundle.js'].map(name=>path.join(__dirname,'test-deps/node_modules',name)));
  files.push(path.join(__dirname,'browser/offline_launch.cjs'),path.join(root,'plugin/tools/rig/e2e/firefox-offline-policies.json'));
 }
 if(names.has('check_mobile_touch_targets.cjs'))files.push(...['browser/mobile-touch-targets.cjs','browser/mutation-fixture.cjs','../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css','../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.css','../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.css'].map(name=>path.join(__dirname,name)));
 if(names.has('check_test_preflight.cjs')){
  const {nativeDetailsStyles}=require('./browser/f14-search-inputs.cjs');
  const {reducedMotionNativeStyles}=require('./browser/preview-inventory.cjs');
  files.push(...['tests/browser/boot-home-first-paint.cjs','tests/browser/f05-details-gate.cjs',
   'tests/browser/f15-actions-diagnostic.cjs','tests/browser/library-card-sizes.cjs',
   'tests/browser/home-heading-layout.cjs','tests/browser/run.cjs','tests/browser/card-artwork-hover.cjs',
   'tests/browser/action-accessibility.cjs','tests/browser/focus-contrast.cjs','tests/browser/glass-contrast.cjs',
   'tests/browser/reduced-motion.cjs','tests/browser/panel-history.cjs','tests/browser/keyboard-panel.cjs','tests/browser/switch-contrast.cjs',
   'tests/browser/home-portrait-preview.cjs','tests/browser/hero-focus.cjs',
   'tests/browser/service-editor.cjs','tests/browser/service-rows-lazy.cjs',
   'tests/browser/startup-geometry.cjs','tests/browser/review20.cjs','tools/browser/review20.cjs',
   'tests/browser/home-preview-return.cjs','tests/browser/f04-preview-click.cjs',
   'tests/browser/forced-colors-focus.cjs',
   'tests/browser/touch-preview-failures.cjs',
   'tests/browser/rtl-diagnostic.cjs',
   'tests/browser/f10-empty-rows.cjs',
   'tests/browser/library-refresh.cjs',
   'tests/browser/preview-actions.cjs',
   ...Object.values(nativeDetailsStyles),...reducedMotionNativeStyles].map(name=>path.join(root,name)));
 }
 if(names.has('check_popup_viewport.cjs'))files.push(...['browser/mutation-fixture.cjs','../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css','test-deps/node_modules/istanbul-lib-instrument/src/index.js','test-deps/node_modules/istanbul-lib-instrument/package.json'].map(name=>path.join(__dirname,name)));
 if(names.has('check_j01_observer.cjs'))files.push(...['playwright/index.js','playwright-core/index.js','playwright-core/package.json','playwright-core/browsers.json','playwright-core/lib/bootstrap.js','playwright-core/lib/coreBundle.js','playwright-core/lib/utilsBundle.js'].map(name=>path.join(__dirname,'test-deps/node_modules',name)));
 if(names.has('check_j01_observer.cjs'))files.push(...['test_j01_evidence.py','j01_evidence.py','perf/ownership_evidence.py','journey_evidence.py','release_evidence.py','server_log_evidence.py','corpus_evidence.py',...fs.readdirSync(path.join(__dirname,'rig')).filter(name=>name.endsWith('.py')).map(name=>'rig/'+name)].map(name=>path.join(__dirname,name)));
 if(names.has('check_a11y_classification.cjs'))files.push(...['axe-core/axe.min.js','axe-core/package.json','playwright/index.js','playwright-core/index.js','playwright-core/package.json','playwright-core/browsers.json','playwright-core/lib/bootstrap.js','playwright-core/lib/coreBundle.js','playwright-core/lib/utilsBundle.js'].map(name=>path.join(__dirname,'test-deps/node_modules',name)));
 if(names.has('check_initial_actor_adoption.cjs'))files.push(...['test_initial_details_customize.cjs','test_initial_details_modal.cjs'].map(name=>path.join(__dirname,name)));
 if(names.has('check_details_tab_cycle.cjs'))files.push(path.join(__dirname,'test_details_tab_cycle.cjs'));
 if(names.has('check_performance_ownership.cjs'))files.push(...['native-loaderless-worker-run250.json','native-loaderless-worker-run251.json'].map(name=>path.join(__dirname,'fixtures/performance',name)));
 if([
  'check_mobile_touch_targets.cjs','check_touch_audit_scope.cjs','check_popup_viewport.cjs',
  'check_lazy_geometry.cjs','check_card_image_geometry.cjs','check_hero_text_geometry.cjs',
  'check_user_scroll_geometry.cjs','check_j21_active_logo.cjs','check_home_row_wait.cjs',
  'check_pointer_preview_perf.cjs'
 ].some(name=>names.has(name))){
  files.push(...['@babel/parser/lib/index.js','@babel/parser/package.json','playwright/index.js','playwright-core/index.js','playwright-core/package.json','playwright-core/browsers.json','playwright-core/lib/bootstrap.js','playwright-core/lib/coreBundle.js','playwright-core/lib/utilsBundle.js'].map(name=>path.join(__dirname,'test-deps/node_modules',name)));
  files.push(...['firefox-offline-policies.json','firefox-offline-prefs.json'].map(name=>path.join(root,'plugin/tools/rig/e2e',name)));
 }
 if(names.has('check_native_startup_contract.cjs')){
  files.push(...['native-startup-replacement.js','test-native-startup-replacement.cjs'].map(name=>path.join(root,'plugin/tools/rig/e2e',name)));
  files.push(...['node_modules.@jellyfin.sdk.bundle.js','main.jellyfin.bundle.js'].map(name=>path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web',name)));
 }
 if(names.has('check_native_startup_context.cjs'))files.push(path.join(__dirname,'native_startup_fixture.cjs'),path.join(__dirname,'test-deps/node_modules/playwright-core/browsers.json'));
 if(names.has('check_native_auth_refresh.cjs')){files.push(...['native_auth_evidence.py','test_native_auth_evidence.py','test_native_auth_refresh_integration.py'].map(name=>path.join(__dirname,name)));files.push(...['node_modules.@jellyfin.sdk.bundle.js','node_modules.axios.bundle.js','78701.10911a248782664da343.chunk.js','node_modules.@tanstack.query-core.bundle.js','node_modules.@tanstack.react-query.bundle.js','node_modules.react-dom.bundle.js','node_modules.@mui.material.bundle.js'].map(name=>path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web',name)));}
 if(names.has('check_native_hls_proof.cjs'))files.push(path.join(__dirname,'native_hls_proof_contract.cjs'),path.join(__dirname,'native_hls_synthetic_fixture.cjs'),path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js'),path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js'),path.join(root,'tools/rig/native_hls_proof.py'));
 if(names.has('check_native_hls_classification.cjs'))files.push(path.join(__dirname,'native_hls_synthetic_fixture.cjs'),path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js'),path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js'));
 if(names.has('check_route_inventory.cjs')){
  files.push(path.join(root,'tests/browser/fixtures/routes-12.x.json'),path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js'),...['@babel/parser/lib/index.js','@babel/parser/package.json'].map(name=>path.join(__dirname,'test-deps/node_modules',name)));
  // Every installed runtime participates in the route/tab comparison, including
  // lazy library chunks. Updating any of them must invalidate the gate result.
  for(const relative of ['rig-runtime-12.0/jellyfin','rig-runtime-12.1/jellyfin','rig-runtime-12.2','rig-runtime-12.3/jellyfin','rig-runtime-12.4-full/rig-runtime-12.4/jellyfin']){
   const directory=path.join(root,'.test-results',relative,'jellyfin-web');
   if(fs.existsSync(path.join(directory,'main.jellyfin.bundle.js')))files.push(...fs.readdirSync(directory).filter(name=>name.endsWith('.js')).map(name=>path.join(directory,name)));
  }
 }
 if(names.has('check_user_pages_look.cjs'))files.push(path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/themes/purplehaze/theme.css'));
 if(adminWeb){
  files.push(...fs.readdirSync(adminWeb).filter(name=>name.endsWith('.css')||/^noto-sans-latin-400-normal\..*\.woff2$/.test(name)).map(name=>path.join(adminWeb,name)));
  files.push(...['_base','dark','light','appletv','blueradiance','purplehaze','wmc'].map(theme=>path.join(adminWeb,'themes',theme,'theme.css')));
  files.push(...['dashboard.css','inter.woff2'].map(name=>path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets',name)));
 }
 if(names.has('check_native_admin_accessibility.cjs'))files.push(path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@mui.icons-material.bundle.js'));
 if(names.has('check_owned_restart_diagnostics.cjs'))files.push(path.join(__dirname,'test_availability_faults.cjs'));
 if(names.has('check_hero_text_geometry.cjs'))files.push(...['browser/hero-text-geometry.cjs','browser/offline_launch.cjs','../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css','../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.css','../plugin/src/Jellyfin.Plugin.Velvetfin/Web/ThemeCssBuilder.cs'].map(name=>path.join(__dirname,name)));
 if(names.has('check_fault_proxy.cjs'))files.push(path.join(__dirname,'test-deps/node_modules/playwright-core/lib/coreBundle.js'));
 return files;
};
const inputs=()=>[...testFiles(),...toolImports(),...fixed.map(name=>path.join(root,name)),...maintained(__dirname),...walk(path.join(root,'plugin/tools/rig/e2e')).filter(file=>/\.(?:[cm]?js|json)$/.test(file)),...walk(path.join(__dirname,'fixtures/jellyfin'))];
const result=inputs();
return [...new Set(result)].sort();
}
module.exports={collectInputs,discoverTests,discoverTestFiles};
if(require.main===module){
 const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
 const files=collectInputs(root);
 for(const file of files)if(!fs.statSync(file).isFile())throw Error('Unit input is not a file: '+file);
 process.stdout.write(JSON.stringify(files.map(file=>path.relative(root,file).replace(/\\/g,'/')))+'\n');
}
