/* Synthetic failure-path checks: the Native journey itself still uses real HTTP. */
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {childSurfaces,assertChildItems}=require('../../plugin/tools/rig/e2e/hidden-library-journey');
const {j12RuntimeWeb,j12NativeUnratedOptions}=require('../../plugin/tools/rig/e2e/journeys-extra');
const {nativeHeaders}=require('../../plugin/tools/rig/e2e/native-probe-auth');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
for(const stage of ['policy','HTML configuration'])test('J12 retains native '+stage+' and failed response bytes after an oracle failure',async()=>{
 const child='b'.repeat(32),token='private-child-token',admin={UserId:'a'.repeat(32),AccessToken:'private-admin-token'},progress={trace:[],reads:[]};
 const scratch=path.resolve(__dirname,'../../.test-results');
 fs.mkdirSync(scratch,{recursive:true});
 const dir=fs.mkdtempSync(path.join(scratch,'j12-native-identity-')),server='c'.repeat(32),device='actual-device',body=Buffer.from(JSON.stringify({User:{Id:child},ServerId:server,AccessToken:token,SessionInfo:{DeviceId:device,UserId:child,ServerId:server}})),ref={path:'auth.bin',sha256:sha(body),byteLength:body.length};
 const authFile=path.join(dir,ref.path);
 fs.writeFileSync(authFile,body);
 const header=`MediaBrowser Client="Jellyfin Web", Device="Chrome", DeviceId="${device}", Version="12.2.0", Token="${token}"`;const request={requestGuid:'request-1',method:'GET',url:'http://127.0.0.1:8197/Users/Me',deviceIdSha256:sha(device),headerSha256:{authorization:sha(header)},tokens:[{sha256:sha(token)}]};const page={requests:[{requestGuid:'request-1',status:200}],nativeAuthArtifactOutput:dir,nativeSessionBootstrap:{serverId:server},sessionDiagnostics:{finish:async()=>({rawDiagnostics:{authenticationRequests:[request],authenticationResponses:[{status:200,fields:{userId:child,serverId:server,tokenSha256:sha(token)},bodyArtifact:ref}]}})},evaluate:async fn=>String(fn).includes('localStorage')?{UserId:child,AccessToken:token}:{client:'Jellyfin Web',version:'12.2.0',device:'Chrome',deviceId:device,base:'http://127.0.0.1:8197/',userId:child,serverId:server}};const original=global.fetch;let index=0;
 const html='<!doctype html><title>Jellyfin</title><script type="application/json" id="velvetfin-config">{"rows":["latestMovies"],"label":"Cinéma"}</script>';
 const denied=stage==='policy'?2:7;
 global.fetch=async(url,options)=>{
  index++;
  const route=new URL(url).pathname;
  if(['/Localization/ParentalRatings','/System/Configuration'].includes(route))assert.match(options.headers.Authorization,/DeviceId="j12-oracle"/);
  else{assert.match(options.headers.authorization,/DeviceId="actual-device"/);assert.doesNotMatch(options.headers.authorization,/j12-oracle/);}
  if(index===denied)return new Response('{"error":"fixture"}',{status:403});
  if(route==='/Users/Me')return Response.json({Id:child,Policy:{MaxParentalRating:5,BlockUnratedItems:['Movie','Series']}});
  if(route==='/Items')return Response.json({Items:[{Id:'movie',OfficialRating:'PG'}],TotalRecordCount:1});
  if(route==='/Users/'+child+'/Views')return Response.json({Items:[{Id:'view'}]});
  if(route==='/Localization/ParentalRatings')return Response.json([{Name:'PG',Value:5}]);
  if(route==='/System/Configuration')return Response.json({MetadataCountryCode:'US'});
  if(route==='/web/'){
   assert.equal(options.headers.Accept,'text/html');
   return new Response(html,{headers:{'Content-Type':'text/html'}});
  }
  return new Response('retired route',{status:404});
 };
 try{
  await assert.rejects(childSurfaces({page,base:'http://127.0.0.1:8197/',expectedId:child,admin,progress}),/J12 oracle GET .* status 403/);
  assert.equal(progress.stage,'native-oracle');
  assert.equal(progress.nativePolicy.MaxParentalRating,5);
  assert.equal(progress.reads.length,denied);
  const failure=progress.reads.at(-1);
  assert.equal(failure.status,403);
  assert.equal(failure.body,'{"error":"fixture"}');
  assert.equal(failure.sha256,sha(failure.body));
  assert.equal(failure.tokenSha256,sha(token));
  if(stage==='HTML configuration'){
   const config=progress.reads.at(-2);
   assert.equal(config.route,'/web/');
   assert.equal(config.provenance.kind,'browser-native');
   assert.equal(config.body,html);
   assert.equal(config.sha256,sha(html));
   assert.equal(config.byteLength,Buffer.byteLength(html));
   assert.match(failure.route,/^\/DisplayPreferences\/velvetfin\?/);
  }
  assert.ok(!JSON.stringify(progress).includes(token));
 }finally{global.fetch=original;fs.unlinkSync(authFile);fs.rmdirSync(dir);}
});

test('J12 retains raw oracle and rendered ID on unrated failure after policy readback',()=>{
 const id='c'.repeat(32),policy={MaxParentalRating:5,BlockUnratedItems:['Movie','Series']},progress={nativePolicy:policy,oracle:{reads:[{route:'/Users/Me',body:JSON.stringify({Policy:policy})}]},actualHome:{rows:[{key:'latestMovies',ids:[id]}]}};
 assert.throws(()=>assertChildItems([id],progress,new Set([id]),new Map([[id,{Id:id,OfficialRating:'Unrated'}]]),new Map([['PG',5]]),5),/unknown or above-PG/);
 assert.deepEqual(progress.violation,{kind:'rating',id,rating:'UNRATED',nativeValue:null,limit:5});assert.equal(progress.oracle.reads[0].route,'/Users/Me');assert.deepEqual(progress.actualHome.rows[0].ids,[id]);assert.deepEqual(progress.nativePolicy.BlockUnratedItems,['Movie','Series']);
});

test('J12 rejects above-PG and unauthorized rendered items',()=>{
 const id='d'.repeat(32),ratings=new Map([['PG',5],['PG-13',10]]);
 assert.throws(()=>assertChildItems([id],{},new Set([id]),new Map([[id,{Id:id,OfficialRating:'PG-13'}]]),ratings,5),/above-PG/);
 assert.throws(()=>assertChildItems([id],{},new Set(),new Map(),ratings,5),/unauthorized/);
});

test('J12 resolves each registered runtime from summary and frozen registry',()=>{
 const root=process.cwd(),registry={servers:['12.0','12.1','12.2','12.3'].map(minor=>({minor,channel:'stable',required:true,runtime:'.test-results/rig-runtime-'+minor+(minor==='12.2'?'':'/jellyfin')}))};
 for(const row of registry.servers){const runtime=path.resolve(root,row.runtime);assert.equal(j12RuntimeWeb(root,registry,{runtime,runtimeVersion:row.minor+'.0'}),path.join(runtime,'jellyfin-web'));assert.throws(()=>j12RuntimeWeb(root,registry,{runtime:path.join(runtime,'wrong'),runtimeVersion:row.minor}),/runtime differs/);}
});
test('J12 binds Native UI option aliases to the SDK enum module',()=>{
 const sdk='36657:function(e,t,n){n.d(t,{d:function(){return r}});var r={Movie:"Movie",Series:"Series"}},35310:function(e,t,n){}';
 for(const alias of ['_','K']){const ui=alias+'=n(36657);translate("Movies"),value:'+alias+'.d.Movie;translate("Shows"),value:'+alias+'.d.Series;BlockUnratedItems';const result=j12NativeUnratedOptions(sdk,ui);assert.equal(result.alias,alias);assert.equal(result.moduleId,'36657');assert.throws(()=>j12NativeUnratedOptions(sdk,ui.replace(alias+'.d.Series','X.d.Series')),/options differ/);assert.throws(()=>j12NativeUnratedOptions(sdk.replace('Series:"Series"','Series:"Other"'),ui),/values differ/);assert.throws(()=>j12NativeUnratedOptions(sdk,ui.replace('n(36657)','n(99999)')),/module unavailable/);}
});

test('Native probe rejects non-loopback and missing device metadata',async()=>{const fields={client:'Jellyfin Web',version:'12.2.0',device:'Chrome',deviceId:'device',base:'http://127.0.0.1:8197/jellyfin',userId:'child',serverId:'server'};const page={evaluate:async()=>fields};const value=await nativeHeaders(page,'secret');assert.equal(value.deviceIdSha256,sha('device'));assert.ok(!JSON.stringify({...value,headers:undefined}).includes('secret'));fields.base='http://example.com/jellyfin';await assert.rejects(nativeHeaders(page,'secret'),/owned loopback/);fields.base='http://127.0.0.1:8197/jellyfin';fields.deviceId='';await assert.rejects(nativeHeaders(page,'secret'),/metadata missing/);});
