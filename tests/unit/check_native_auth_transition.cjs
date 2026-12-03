'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {classify,logoutControlMatches,uniqueNearest}=require('../../plugin/tools/rig/e2e/native-auth-transition');

test('native auth source validation only runs for completed transitions',()=>{
 const summary={runtimeVersion:'12.2',port:8197,baseUrl:'/jellyfin',nativeWebProfile:{files:[]}};
 const check=(authenticationActions,expectedReads)=>{
  let sourceReads=0;
  const nativeAuthTrace={
   schema:'native-auth-cdp/v2',browserVersion:'151.0.7922.34',commands:[],
   get documentRequests(){sourceReads++;return [];}
  };
  const result=classify({authenticationActions,nativeAuthTrace},{},{output:__dirname,summary});
  assert.deepEqual(result,{startup:[],logout:[]},'An incomplete trace cannot qualify diagnostics');
  assert.equal(sourceReads,expectedReads,'Only completed native transitions need source validation');
 };
 check(undefined,0);
 check([],0);
 check([{kind:'sign-in',completed:false},{kind:'sign-out',completed:1}],0);
 check([{kind:'other',completed:true}],0);
 for(const kind of ['sign-in','sign-out'])check([{kind,completed:true}],1);
});

function fixture(){const base='http://127.0.0.1:8197/jellyfin/',token='a'.repeat(64),headers={authorization:'b'.repeat(64)},common={method:'GET',url:base+'Users/actor',userId:'actor',tokenSha256:token,deviceIdSha256:'c'.repeat(64),headerSha256:headers};return{base,action:{userId:'actor',tokenSha256:token,start:10,completedAt:30,preRevocationControl:{...common,headerSha256:{...headers},status:200,startedAt:11,completedAt:12},revocationControl:{...common,headerSha256:{...headers},status:401,startedAt:28,completedAt:29}}};}
test('logout control requires real prior actor success and same native authorization after revocation',()=>{const {base,action}=fixture();assert(logoutControlMatches(action,base,15,()=>({Id:'actor'})));for(const mutate of [x=>x.preRevocationControl.status=401,x=>x.preRevocationControl.userId='other',x=>x.preRevocationControl.tokenSha256='f'.repeat(64),x=>x.revocationControl.deviceIdSha256='f'.repeat(64),x=>x.revocationControl.headerSha256.authorization='f'.repeat(64),x=>x.revocationControl.status=500,x=>x.preRevocationControl.completedAt=16]){const v=fixture();mutate(v.action);assert.equal(logoutControlMatches(v.action,v.base,15,()=>({Id:'actor'})),false);}assert.equal(logoutControlMatches(action,base,15,()=>({Id:'other'})),false);assert.equal(logoutControlMatches(action,base,15,()=>{throw Error('missing actual body');}),false);});
test('socket pairing uses a unique closest event and rejects ties',()=>{assert.equal(uniqueNearest([{at:101},{at:116}],115).at,116);assert.equal(uniqueNearest([{at:114},{at:116}],115),null);assert.equal(uniqueNearest([],115),null);});
test('nearby failed sockets pair uniquely by exact token and reject ties or reuse',()=>{
 const {pairFailedSockets}=require('../../plugin/tools/rig/e2e/native-auth-transition'),old='a'.repeat(64),rows=[{at:1000,tokenSha256:old},{at:1050,tokenSha256:null}],events=[{at:1001,tokenSha256:old,index:2},{at:1055,tokenSha256:null,index:3}];assert.deepEqual(pairFailedSockets(rows,events),[2,3]);
 assert.equal(pairFailedSockets(rows,[events[0],{...events[1],tokenSha256:old}]),null);assert.equal(pairFailedSockets([{at:1000,tokenSha256:null}],[{at:999,tokenSha256:null,index:1},{at:1001,tokenSha256:null,index:2}]),null);assert.equal(pairFailedSockets([{at:1000,tokenSha256:null},{at:1010,tokenSha256:null}],[{at:1001,tokenSha256:null,index:1}]),null);
});
test('literal null-token sentinel requires source-bound logout and prior identity recovery',()=>{
 const {literalNullEvidence}=require('../../plugin/tools/rig/e2e/native-auth-transition'),sha=require('node:crypto').createHash('sha256').update('null').digest('hex'),value={tokenHashes:[sha],issuedTokenHashes:['a'.repeat(64),'b'.repeat(64)],sdkHeaderSource:true,logoutAncestor:true,pre200:true,post401:true,sameIdentity:true,afterRevoke:true,insideCompletedLogout:true,laterActorRecovery:true};assert.equal(literalNullEvidence(value),true);
 for(const key of ['sdkHeaderSource','logoutAncestor','pre200','post401','sameIdentity','afterRevoke','insideCompletedLogout','laterActorRecovery'])assert.equal(literalNullEvidence({...value,[key]:false}),false,key);assert.equal(literalNullEvidence({...value,tokenHashes:['f'.repeat(64)]}),false);assert.equal(literalNullEvidence({...value,tokenHashes:[sha,'f'.repeat(64)]}),false);assert.equal(literalNullEvidence({...value,issuedTokenHashes:[sha]}),false);
});
test('sign-out of a distinct fixture actor binds the old and replacement account and the old document',()=>{
 const {accountSwitchMatches}=require('../../plugin/tools/rig/e2e/native-auth-transition');
 const actors=['a'.repeat(32),'b'.repeat(32)],token='c'.repeat(64),header='d'.repeat(64),device='e'.repeat(64);
 const bootstrap={userId:actors[0],tokenSha256:token};
 const action={userId:actors[0],tokenSha256:token,preRevocationControl:{deviceIdSha256:device}};
 const later={userId:actors[1]};
 const headers={headerSha256:{authorization:header},deviceIdSha256:device,queryParameters:[],tokens:[{header:'authorization',sha256:'f'.repeat(64)}]};
 const request={...headers,frameId:'frame',loaderId:'old-loader'};
 const revoke={frameId:'frame',loaderId:'old-loader'};
 assert.equal(accountSwitchMatches(actors,bootstrap,action,later,headers,request,[revoke]),true);
 for(const candidate of [
  [undefined,bootstrap,action,later,headers,request,[revoke]],
  [[...actors].reverse(),bootstrap,action,later,headers,request,[revoke]],
  [actors,bootstrap,{...action,tokenSha256:'g'},later,headers,request,[revoke]],
  [actors,bootstrap,action,{userId:actors[0]},headers,request,[revoke]],
  [actors,bootstrap,action,later,headers,{...request,headerSha256:{}},[revoke]],
  [actors,bootstrap,action,later,headers,{...request,queryParameters:[{name:'other'}]},[revoke]],
  [actors,bootstrap,action,later,headers,{...request,loaderId:'new-loader'},[revoke]]
 ]) assert.equal(accountSwitchMatches(...candidate),false);
});
