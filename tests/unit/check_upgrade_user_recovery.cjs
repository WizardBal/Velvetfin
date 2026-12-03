'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {recover}=require('../../plugin/tools/rig/e2e/upgrade-user-recovery');
function scenario(responses){let now=0,index=0;const attempts=[];return{attempts,run:()=>recover({request:{get:async()=>{const item=responses[index++];if(item instanceof Error)throw item;return{status:()=>item.status,body:async()=>Buffer.from(item.body)};}},url:'http://127.0.0.1/jellyfin/Users/actor',token:'private-token',userId:'actor',headers:{authorization:'MediaBrowser Token="private-token"'},attempts,deadline:1000,now:()=>now,sleep:async n=>{now+=n;}})};}
test('records a real 503 body and requires successful same-user 200 recovery',async()=>{
 const s=scenario([{status:503,body:'unavailable'},{status:200,body:'{"Id":"actor"}'}]),value=await s.run();assert.equal(value.status,200);assert.equal(value.userId,'actor');assert.deepEqual(s.attempts.map(x=>x.status),[503,200]);assert.equal(Buffer.from(s.attempts[0].body.base64,'base64').toString(),'unavailable');assert(!JSON.stringify(s.attempts).includes('private-token'));
});
test('unexpected statuses, malformed 200, wrong user, and transport errors block',async()=>{
 for(const item of [{status:401,body:''},{status:200,body:''},{status:200,body:'{"Id":"other"}'},new Error('transport failed')]){const s=scenario([item]);await assert.rejects(s.run());assert.equal(s.attempts.length,1);}
});
