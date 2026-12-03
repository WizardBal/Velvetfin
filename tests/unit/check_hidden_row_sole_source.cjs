'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {browserIdentity,uniqueRow,restoreNativeLibraryViews,ensureVisibleRows,ensureHiddenRows,ensureCompleteFeed,ensureInjectedRows}=require('../../plugin/tools/rig/e2e/hidden-row-sole-source');
const crypto=require('node:crypto'),vm=require('node:vm');
function identityFixture(persisted=false){
 const base='http://127.0.0.1:8096/jellyfin/',user={UserId:'actor-id',AccessToken:'private-fixture-token'},sha=value=>crypto.createHash('sha256').update(value).digest('hex');
 const native={client:'Jellyfin Web',version:'12.4.0',device:'Chrome',deviceId:'owned-device',base:base.replace(/\/$/,''),userId:user.UserId,serverId:'server-id'};
 const store={Servers:[{Id:native.serverId,UserId:user.UserId,AccessToken:user.AccessToken}]};
 const action={kind:'sign-in',start:100,completed:true,completedAt:200,userId:user.UserId,serverId:native.serverId,tokenSha256:sha(user.AccessToken),nativeIdentity:{uid:user.UserId,userId:user.UserId,serverId:native.serverId}};
 const bootstrap={userId:user.UserId,serverId:native.serverId,tokenSha256:sha(user.AccessToken),verified:true};
 const page={evaluate:async(fn,arg)=>vm.runInNewContext('('+fn.toString()+')('+JSON.stringify(arg)+')',{window:{ApiClient:{appName:()=>native.client,appVersion:()=>native.version,deviceName:()=>native.device,deviceId:()=>native.deviceId,serverAddress:()=>native.base,getCurrentUserId:()=>native.userId,serverId:()=>native.serverId}},localStorage:{getItem:()=>JSON.stringify(store)}})};
 if(persisted)page.nativeSessionBootstrap=bootstrap;else page.nativeAuthenticationActions=[action];
 return{base,user,native,store,bootstrap,page,check:()=>browserIdentity(page,base,user)};
}
test('sole-source accepts completed interactive sign-in and verified persisted session with real native headers',async()=>{
 for(const persisted of [false,true]){const fixture=identityFixture(persisted),identity=await fixture.check();assert.equal(identity.userId,fixture.user.UserId);assert.equal(identity.serverId,fixture.native.serverId);assert.equal(identity.headers.authorization.includes('Token="'+fixture.user.AccessToken+'"'),true);}
 const fixture=identityFixture();fixture.page.nativeSessionBootstrap={...fixture.bootstrap,serverId:'stale-server'};await fixture.check();
});
test('sole-source rejects actor, server, base and token disagreement in live SDK, stored credentials and retained evidence',async()=>{
 const mutations=[
  f=>f.native.userId='other',f=>f.native.serverId='other',f=>f.native.base='http://127.0.0.1:8097/jellyfin',f=>f.native.base='http://127.0.0.1:8096/other',
  f=>f.store.Servers[0].UserId='other',f=>f.store.Servers[0].AccessToken='different-secret',f=>f.store.Servers[0].Id='other',
  f=>f.store.Servers.push({...f.store.Servers[0]}),f=>f.store.Servers=[],f=>f.user.AccessToken='different-secret',
  f=>{const evidence=f.page.nativeAuthenticationActions?.[0]||f.page.nativeSessionBootstrap;evidence.userId='other';},
  f=>{const evidence=f.page.nativeAuthenticationActions?.[0]||f.page.nativeSessionBootstrap;evidence.serverId='other';},
  f=>{const evidence=f.page.nativeAuthenticationActions?.[0]||f.page.nativeSessionBootstrap;evidence.tokenSha256='wrong';}
 ];
 for(const persisted of [false,true])for(const mutate of mutations){const fixture=identityFixture(persisted);mutate(fixture);await assert.rejects(fixture.check(),/identity differs/);}
});
const ids=Array.from({length:8},(_,i)=>'item'+i),keys=['recent','latestMovies','decade:2020','genre:Rig Hidden Sole Source'],pools=Object.fromEntries(keys.map(key=>[key,[...ids]]));
const visible=()=>({actor:'fixture',rootCount:1,ids:[...ids],rows:keys.map(key=>({key,ids:[...ids]}))});
const hidden=()=>({actor:'fixture',rootCount:1,ids:[],rows:[]});
test('each row needs distinct titles from its own complete query pool',()=>{ensureVisibleRows(visible(),pools);let row=visible();row.rows.pop();assert.throws(()=>ensureVisibleRows(row,pools));row=visible();row.rows[0].ids[0]='foreign';assert.throws(()=>ensureVisibleRows(row,pools));row=visible();row.rows[1].ids[0]=row.rows[1].ids[1];assert.throws(()=>ensureVisibleRows(row,pools));const narrowed={...pools,recent:ids.slice(1)};assert.throws(()=>ensureVisibleRows(visible(),narrowed));});
test('hidden source is excluded from all Home surfaces and exact target rows',()=>{ensureHiddenRows(hidden(),keys,ids);let row=hidden();row.ids=['item0'];assert.throws(()=>ensureHiddenRows(row,keys,ids));row=hidden();row.rows=[{key:keys[0],ids:['item1']}];assert.throws(()=>ensureHiddenRows(row,keys,ids));row=hidden();row.rootCount=2;assert.throws(()=>ensureHiddenRows(row,keys,ids));});
test('finished Anime feed must match every distinct independent eligible title',()=>{ensureCompleteFeed(ids,ids);assert.throws(()=>ensureCompleteFeed(ids.slice(0,-1),ids));assert.throws(()=>ensureCompleteFeed([...ids.slice(0,-1),ids[0]],ids));assert.throws(()=>ensureCompleteFeed([...ids.slice(0,-1),'foreign'],ids));});
test('fresh injected rows match admin configuration and include each required family',()=>{const admin={Rows:'recent,latestMovies,decades,genres'},raw=JSON.stringify({rows:['recent','latestMovies','decades','genres']});assert.equal(ensureInjectedRows(raw,admin).length,4);assert.throws(()=>ensureInjectedRows(null,admin));assert.throws(()=>ensureInjectedRows(JSON.stringify({rows:['recent','latestMovies','decades']}),admin));assert.throws(()=>ensureInjectedRows(raw,{Rows:'recent,latestMovies,decades'}));assert.throws(()=>ensureInjectedRows(JSON.stringify({rows:['genres','recent','latestMovies','decades']}),admin));});

test('exact row identity excludes longer genre names and rejects duplicates',async()=>{const rows=['genre:Action','genre:Action & Adventure'];const page={raw:{locator:selector=>({count:async()=>rows.filter(key=>selector==='#indexPage:not(.hide) .mqh-row[data-row='+JSON.stringify(key)+']').length})}};await uniqueRow(page,'genre:Action');rows.push('genre:Action');await assert.rejects(uniqueRow(page,'genre:Action'),/ambiguous/);await assert.rejects(uniqueRow(page,'genre:Missing'),/ambiguous/);});

test('J11 retires the renamed library before the next journey reads native views', async () => {
 const restored = [{Id: 'original', Name: 'TV Shows'}, {Id: 'movies', Name: 'Movies'}];
 const stale = [{Id: 'renamed', Name: 'Anime'}, ...restored];
 let views = stale, restarts = 0;
 const read = async () => views;
 const restart = async () => { restarts++; views = restored; };
 assert.deepEqual(await restoreNativeLibraryViews(read, restart, 'original', 'renamed'), {restarted: true, views: restored});
 assert.deepEqual(await restoreNativeLibraryViews(read, restart, 'original', 'renamed'), {restarted: false, views: restored});
 assert.deepEqual(await restoreNativeLibraryViews(read, restart, 'original', 'original'), {restarted: false, views: restored});
 assert.equal(restarts, 1);
 await assert.rejects(restoreNativeLibraryViews(async () => stale, async () => {}, 'original', 'renamed'), /did not retire/);
 await assert.rejects(restoreNativeLibraryViews(async () => [{Id: 'wrong', Name: 'TV Shows'}], restart, 'original', 'renamed'), /did not retire/);
});
