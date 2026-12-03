'use strict';
// The sandbox receives detached copies; neither tests nor Stryker write the host installation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const native='.test-results/rig-runtime-12.2/jellyfin-web',browserDir='.test-results/playwright-browsers';
const pins={'main.jellyfin.d0fe7ebed50c35511f89.css':'eb16dc57ba5e34ffb42746e245bea2db6ec2c06df722ee7ab1aab084d7fb262d','node_modules.@jellyfin.sdk.bundle.js':'3099b14b90b3940b4917108b630adbe250fc29b4f2d19d6737f46487aaf941fe','main.jellyfin.bundle.js':'5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e','node_modules.axios.bundle.js':'d5af675fc6041e78db9918bd9464db7f4410fc51f484736a8bf296828920e34d','78701.10911a248782664da343.chunk.js':'e1d543f94450b1d8d58f5021527b42d36675798064df2e7702c6a37d74ec6e08','node_modules.@tanstack.query-core.bundle.js':'efd6fb458620923fc1dc34b5407761697a07a4895b48d907b37b8e072bc716c0','node_modules.@tanstack.react-query.bundle.js':'bb002208310a222476a272f8389fb33a7f7b6c35e00b715b1d304d25a478e1a2','node_modules.react-dom.bundle.js':'d40ac0dd2fca0fa59eba45b1205c416950173bcd493af3ae237be2c7961da78c','node_modules.@mui.material.bundle.js':'847f30b3ac3d7a6f6eddab89f1ddf4d1c89dacc399d21b6c448455f97db7649d','node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js':'5c8e9855ec855dc9805acef67cdb652482c092f637fcb55161fba3fad34455ed'};
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{const p=path.join(dir,entry.name);if(entry.isSymbolicLink())throw Error('runtime input contains a symlink: '+p);return entry.isDirectory()?files(p):entry.isFile()?[p]:[];});}
function chromiumDebugLog(file){
 const parent=path.dirname(file);
 return path.basename(file)==='debug.log'&&path.basename(parent)==='chrome-headless-shell-win64'&&/^chromium_headless_shell-\d+$/.test(path.basename(path.dirname(parent)));
}
function inventory(dir){return Object.fromEntries(files(dir).filter(file=>!chromiumDebugLog(file)).map(file=>[path.relative(dir,file).replace(/\\/g,'/'),hash(file)]).sort(([a],[b])=>a.localeCompare(b)));}
function relativeParts(relative){
 const parts=relative.split('/');
 if(parts.some(part=>!part||part==='.'||part==='..'||/[\\:\u0000]/.test(part)))throw Error('invalid frozen runtime path: '+relative);
 return parts;
}
function readWebInputs(source,releaseRoot,receiptFile){
 const prefix=path.relative(releaseRoot,source).replace(/\\/g,'/')+'/';
 relativeParts(prefix.slice(0,-1));
 const {runtime_web_roots:roots,consumed_inputs:inputs}=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
 if(!Array.isArray(roots)||!roots.includes(native)||!inputs||typeof inputs!=='object')throw Error('missing frozen unit web fixture inventory');
 for(const root of roots){
  const parts=relativeParts(root);
  if(parts[0]!=='.test-results'||parts.at(-1)!=='jellyfin-web')throw Error('invalid frozen web fixture root: '+root);
 }
 return Object.fromEntries(Object.entries(inputs).filter(([name])=>roots.some(root=>name.startsWith(prefix+root+'/'))).map(([name,digest])=>[name.slice(prefix.length),digest]));
}
function checkedFile(root,relative){
 const file=path.join(root,...relativeParts(relative));
 if(!fs.lstatSync(file).isFile()||path.relative(file,fs.realpathSync(file))!=='')throw Error('unexpected path in frozen runtime: '+relative);
 return file;
}
function prepareDirectory(root,relative){
 let directory=root;
 for(const part of relativeParts(relative)){
  directory=path.join(directory,part);
  try{fs.mkdirSync(directory);}catch(error){if(error.code!=='EEXIST')throw error;}
  if(!fs.lstatSync(directory).isDirectory())throw Error('sandbox runtime path is redirected: '+directory);
 }
}
function provision(source,target,expected=pins,webInputs){
 source=fs.realpathSync(source);target=fs.realpathSync(target);
 if(source===target||source.startsWith(target+path.sep)||target.startsWith(source+path.sep))throw Error('runtime source and sandbox must be separate');
 const mandatory=Object.fromEntries(Object.entries(expected).map(([name,digest])=>[native+'/'+name,digest]));
 const selected=webInputs??mandatory;
 for(const [relative,digest] of Object.entries(mandatory))if(selected[relative]!==digest)throw Error('missing or unpinned native fixture: '+relative);
 const web=Object.entries(selected).map(([relative,digest])=>{
  const file=checkedFile(source,relative);
  if(!/^[0-9a-f]{64}$/.test(digest)||hash(file)!==digest)throw Error('missing or unpinned native fixture: '+relative);
  return {relative,digest,file};
 });
 const metadata=path.join(source,'tools/test-deps/node_modules/playwright-core/browsers.json');
 const metadataBytes=fs.readFileSync(metadata),rows=JSON.parse(metadataBytes).browsers;
 const executables=process.platform==='win32'?{chromium:'chrome-win64/chrome.exe','chromium-headless-shell':'chrome-headless-shell-win64/chrome-headless-shell.exe',firefox:'firefox/firefox.exe',webkit:'Playwright.exe'}:process.platform==='darwin'?{chromium:process.arch==='arm64'?'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing':'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing','chromium-headless-shell':process.arch==='arm64'?'chrome-headless-shell-mac-arm64/chrome-headless-shell':'chrome-headless-shell-mac-x64/chrome-headless-shell',firefox:'firefox/Nightly.app/Contents/MacOS/firefox',webkit:'pw_run.sh'}:{chromium:process.arch==='arm64'?'chrome-linux/chrome':'chrome-linux64/chrome','chromium-headless-shell':process.arch==='arm64'?'chrome-linux/headless_shell':'chrome-headless-shell-linux64/chrome-headless-shell',firefox:'firefox/firefox',webkit:'pw_run.sh'};
 const browsers=[];
 for(const [name,executable] of Object.entries(executables)){
  const row=rows.find(item=>item.name===name);if(!row)throw Error('missing pinned browser metadata: '+name);
  const revisions=[...new Set([row.revision,...Object.values(row.revisionOverrides||{})].map(String))];
  if(revisions.some(value=>!/^\d+$/.test(value)))throw Error('invalid browser revision: '+name);
  const installed=revisions.map(revision=>path.join(source,browserDir,name.replaceAll('-','_')+'-'+revision)).filter(browser=>fs.existsSync(path.join(browser,executable))&&fs.statSync(path.join(browser,executable)).isFile());
  if(!installed.length)throw Error('missing pinned browser executable: '+name);
  for(const browser of installed)browsers.push({name,browser,before:inventory(browser)});
 }
 const results=path.join(target,'.test-results');
 if(fs.existsSync(results)&&path.relative(results,fs.realpathSync(results))!=='')throw Error('sandbox results path is redirected');
 if(fs.existsSync(path.join(target,native))||fs.existsSync(path.join(target,browserDir)))throw Error('sandbox runtime destination already exists');
 for(const directory of new Set(web.map(({relative})=>path.posix.dirname(relative))))prepareDirectory(target,directory);
 const copied=web.map(({relative,file})=>{
  const destination=path.join(target,relative);
  fs.copyFileSync(file,destination,fs.constants.COPYFILE_EXCL);
  return destination;
 });
 for(const {browser} of browsers)fs.cpSync(browser,path.join(target,browserDir,path.basename(browser)),{recursive:true,errorOnExist:true,force:false,filter:file=>!chromiumDebugLog(file)});
 const metaCopy=path.join(target,browserDir,'browsers.json');fs.writeFileSync(metaCopy,metadataBytes,{flag:'wx'});
 for(const {name,browser,before} of browsers)if(JSON.stringify(before)!==JSON.stringify(inventory(path.join(target,browserDir,path.basename(browser))))||JSON.stringify(before)!==JSON.stringify(inventory(browser)))throw Error(name+' inventory changed during provisioning');
 for(const {relative,digest,file} of web)if(hash(checkedFile(target,relative))!==digest||hash(file)!==digest)throw Error('native fixture changed during provisioning: '+relative);
 if(!fs.readFileSync(metadata).equals(metadataBytes))throw Error('browser metadata changed during provisioning');
 if(expected===pins){
  const original=path.join(source,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js');
  const pristine=path.join(target,browserDir,'mutation-pristine/velvetfin.js');
  const digest=hash(original);
  fs.mkdirSync(path.dirname(pristine),{recursive:true});fs.copyFileSync(original,pristine,fs.constants.COPYFILE_EXCL);
  if(hash(pristine)!==digest||hash(original)!==digest)throw Error('pristine production source changed during copy');
 }
 return [...copied,...files(path.join(target,browserDir)).filter(file=>!chromiumDebugLog(file))];
}
module.exports={provision,readWebInputs,files,pins};
