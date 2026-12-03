'use strict';
// Pure import: no subject selection, process launch, writes, or test execution.
const fs=require('node:fs'),path=require('node:path');
const engines=Object.freeze(['chromium','firefox','webkit']);
const profiles=Object.freeze(['desktop','phone']),directions=Object.freeze(['ltr','rtl']),entries=Object.freeze(['runtime-only','boot-first']);
const controls=Object.freeze(['unguarded-opt-out-css','broken-result-link']);
const expected=selected=>selected.flatMap(engine=>[...profiles.flatMap(profile=>directions.flatMap(dir=>entries.map(entry=>`${engine}: ${profile} ${dir} ${entry} native Search journey`))),...profiles.flatMap(profile=>directions.map(dir=>`${engine}: ${profile} ${dir} native Search keyboard traversal and focus`)),...controls.map(control=>`${engine}: detects ${control}`)]);
const nativeRuntime='.test-results/rig-runtime-12.3/jellyfin/jellyfin-web';
const nativeDetailsStyles=Object.freeze({
 details:nativeRuntime+'/itemDetails.c8609767f06ba1b9d6a9.css',
 scrollButtons:nativeRuntime+'/49275.667e823ce6c9b896cd5b.css'
});
const browserPackages=['playwright','playwright-core'].map(name=>'tools/test-deps/node_modules/'+name);
function nativeFiles(root){
 const names=fs.readdirSync(path.join(root,nativeRuntime));
 const one=(prefix,suffix)=>{const matches=names.filter(name=>name.startsWith(prefix)&&name.endsWith(suffix));if(matches.length!==1)throw Error('Expected exactly one retained '+prefix+'*'+suffix);return nativeRuntime+'/'+matches[0];};
 return {main:one('main.jellyfin.','.css'),search:one('search.','.css'),searchChunk:one('search.','.chunk.js'),card:'tools/fixtures/jellyfin/card.css'};
}
function inputFiles(root){
 const tree=relative=>fs.readdirSync(path.join(root,relative),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(item=>{const file=relative+'/'+item.name;if(item.isSymbolicLink())throw Error('Unexpected Search dependency link: '+file);return item.isDirectory()?tree(file):item.isFile()?[file]:[];});
 return [...new Set(['tests/unit/check_f14_search_gate.cjs','tools/browser/f14-search-production.cjs','tools/browser/f14-search-fixture.cjs','tools/browser/f14-search-inputs.cjs','tools/browser/offline_launch.cjs','plugin/tools/rig/e2e/firefox-offline-policies.json','plugin/src/Jellyfin.Plugin.Velvetfin/Web/ThemeCssBuilder.cs','tools/test_assets.cjs',...Object.values(nativeFiles(root)),...browserPackages.flatMap(tree)])].sort();
}
function results(report,context={}){
 const names=expected(engines),tests=Array.isArray(report?.tests)?report.tests:[],errors=[];
 if(report?.schema!=='velvetfin-f14-search-production/v1'||report.passed!==true||report.complete!==true||report.qualifying!==true||report.errors?.length)errors.push('Search production report is absent, incomplete or failed');
 if(tests.length!==names.length||new Set(tests.map(test=>test?.name)).size!==names.length||names.some(name=>!tests.some(test=>test?.name===name&&test.passed===true&&!test.skipped&&!test.todo)))errors.push('Search exact three-engine/profile/direction/entry/control inventory is incomplete');
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
 if(!context.subject||!context.inputHashes)errors.push('Search acceptance requires the owning gate subject and input hashes');
 else{
  if(report?.subject?.id!==context.subject.id||report?.subject?.kind!==context.subject.kind||!same(report?.subject?.outputHashes,context.subject.outputHashes))errors.push('Search subject differs from the owning gate');
  if(!same(report?.inputHashes,context.inputHashes))errors.push('Search frozen input inventory differs from the owning gate');
  for(const name of ['boot.js','velvetfin.js','theme-core.css'])if(report?.selectedAssets?.[name]?.sha256!==context.subject.outputHashes[name])errors.push('Search selected asset mismatch: '+name);
 }
 if(!same(report?.engines,engines)||!same(report?.expected,names)||!Array.isArray(report?.browsers)||report.browsers.length!==engines.length||engines.some(engine=>report?.browsers?.filter(browser=>browser?.engine===engine&&browser.version&&/^[a-f0-9]{64}$/.test(browser.sha256)).length!==1))errors.push('Search engine/execution inventory is incomplete');
 if(!Array.isArray(report?.transformations)||report.transformations.length!==0)errors.push('Search production entrypoints must execute unmodified');
 return {passed:errors.length===0,errors,tests};
}
module.exports={engines,profiles,directions,entries,controls,expected,nativeRuntime,nativeDetailsStyles,browserPackages,nativeFiles,inputFiles,results};
