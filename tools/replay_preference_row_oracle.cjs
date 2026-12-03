/* Offline oracle replay; retained responses only. No network client is used. */
'use strict';
const fs=require('node:fs');
const {readOracle}=require('../plugin/tools/rig/e2e/j08-rows');
(async()=>{
 const input=JSON.parse(fs.readFileSync(0,'utf8'));
 if(!input||!Array.isArray(input.reads)||!Number.isSafeInteger(input.nowMs)||typeof input.timeZone!=='string'||!input.timeZone)throw Error('replay input missing');
 process.env.TZ=input.timeZone;if(Intl.DateTimeFormat().resolvedOptions().timeZone!==input.timeZone)throw Error('replay time zone unavailable');
 const origin=new URL(input.base);if(!['http:','https:'].includes(origin.protocol)||!['127.0.0.1','localhost','[::1]'].includes(origin.hostname)||origin.username||origin.password||origin.hash||origin.search)throw Error('replay origin invalid');
 const used=new Set(),get=async route=>{const expected=new URL(route.replace(/^\/+/,''),input.base.endsWith('/')?input.base:input.base+'/').href;const index=input.reads.findIndex((row,i)=>!used.has(i)&&row.url===expected&&row.method==='GET');if(index<0)throw Error('missing retained exact oracle GET '+expected);used.add(index);return JSON.parse(input.reads[index].rawBody);};
 const model=await readOracle({get,userId:input.userId,settings:input.settings,config:input.config,prefs:input.prefs,requireComplete:true,nowMs:input.nowMs});
 if(used.size!==input.reads.length)throw Error('unused retained oracle GET');process.stdout.write(JSON.stringify({model,consumed:used.size})+'\n');
})().catch(error=>{process.stderr.write(String(error.stack||error)+'\n');process.exitCode=1;});