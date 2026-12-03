'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {matches}=require('../plugin/tools/rig/e2e/offline-proof');
const url='http://127.0.0.1:8197/jellyfin/Velvetfin/Settings',image='http://127.0.0.1:8197/jellyfin/Items/fixture/Images/Primary',error='net::ERR_INTERNET_DISCONNECTED';
function fixture(){return{name:'offline-twenty-seconds',observations:{offlineWindow:{start:1000,end:21000,url,cacheMode:'no-store',offlineNavigator:true,onlineNavigator:true,onlineBefore:{url,failed:false,status:200},probe:{url,failed:true},restored:{url,failed:false,status:200},restoredStatus:200}},requests:[{url,method:'GET',status:200,at:900},{url,method:'GET',at:1100},{url,method:'GET',status:200,at:21100},{url:image,method:'GET',at:950}],failedRequests:[{url,error,at:1100},{url:image,error,at:1200}],sockets:[]};}
const entry=(address=image)=>({type:'error',url:address,text:'Failed to load resource: '+error,at:1200});
test('offline accounting binds actual resource failures to the proven authenticated twenty-second outage',()=>{const r=fixture();assert(matches(r,entry()));assert(matches(r,{...entry(url),at:1100}));});
test('offline accounting accepts read-only HomeReads POST failure while rejecting mutating or parameterized POSTs',()=>{
 const homeReads='http://127.0.0.1:8197/jellyfin/Velvetfin/HomeReads';
 const base=fixture();
 base.requests.push({url:homeReads,method:'POST',at:1050});
 base.failedRequests.push({url:homeReads,error,at:1150});
 assert(matches(base,{...entry(homeReads),at:1150}));
 for(const badUrl of [homeReads+'?x=1','http://127.0.0.1:8197/jellyfin/DisplayPreferences/velvetfin']){
  const r=fixture();
  r.requests.push({url:badUrl,method:'POST',at:1050});
  r.failedRequests.push({url:badUrl,error,at:1150});
  assert(!matches(r,{...entry(badUrl),at:1150}),badUrl);
 }
});
test('offline accounting rejects a missing or unsuccessful before/probe/recovery observation',()=>{for(const phase of ['onlineBefore','probe','restored']){const r=fixture();delete r.observations.offlineWindow[phase];assert(!matches(r,entry()),phase);}for(const status of [401,500,true,NaN]){const r=fixture();r.observations.offlineWindow.restored.status=status;assert(!matches(r,entry()));}const r=fixture();r.requests=r.requests.filter(q=>q.at<21000);assert(!matches(r,entry()));});
test('offline accounting never accepts another origin, a generic JS error or an HTTP failure',()=>{for(const bad of [{...entry(),url:'http://127.0.0.1:8198/image'},{...entry(),text:'TypeError: arbitrary bug'},{...entry(),text:'Failed to load resource: the server responded with a status of 401 (Unauthorized)'},{...entry(),type:'warning'}])assert(!matches(fixture(),bad));});
test('offline accounting requires matching real failed-request evidence and a GET consumer',()=>{for(const mutate of [r=>r.failedRequests=[],r=>r.failedRequests[1].error='net::ERR_FAILED',r=>r.failedRequests[1].at=22000,r=>r.requests.find(q=>q.url===image).method='POST',r=>r.observations.offlineWindow.probe.url+='other']){const r=fixture();mutate(r);assert(!matches(r,entry()));}});
test('offline socket accounting matches the real failed socket while preserving redacted token storage',()=>{const r=fixture(),address='ws://127.0.0.1:8197/jellyfin/socket?ApiKey=private-fixture-token';r.sockets=[{url:address.replace('private-fixture-token','REDACTED'),createdAt:1150,errors:[error]}];const e={...entry(),url:'http://127.0.0.1:8197/jellyfin/web/native-sdk.js',text:"WebSocket connection to '"+address+"' failed: Error in connection establishment: "+error};assert(matches(r,e));});
test('offline socket accounting rejects absent transport proof, foreign sockets and unrelated socket failures',()=>{for(const address of ['ws://127.0.0.1:8198/socket?ApiKey=x','wss://127.0.0.1:8197/jellyfin/socket?ApiKey=x','ws://127.0.0.1:8197/unrelated?ApiKey=x']){const r=fixture();r.sockets=[{url:address,createdAt:1150,errors:[error]}];assert(!matches(r,{...entry(),text:"WebSocket connection to '"+address+"' failed: Error in connection establishment: "+error}));}const r=fixture();assert(!matches(r,{...entry(),text:"WebSocket connection to 'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=x' failed: Error in connection establishment: "+error}));});
test('offline metadata must be finite, complete and inside the actual full outage window',()=>{for(const [key,value]of [['start',true],['end',NaN],['end',20000],['offlineNavigator',false],['onlineNavigator',false],['cacheMode','default']]){const r=fixture();r.observations.offlineWindow[key]=value;assert(!matches(r,entry()),key);}for(const at of [999,21001,NaN,true])assert(!matches(fixture(),{...entry(),at}));});
