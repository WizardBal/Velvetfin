'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('J01 browser first-paint, actor, duplicate and pending-request counterexamples',()=>{
 const file=path.resolve(__dirname,'../../plugin/tools/rig/e2e/j01-observer-browser-test.js');
 const result=spawnSync(process.execPath,[file],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8',timeout:120000});
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
});
test('S-09 J01 derives its config from the exact native web response bytes',async t=>{
 const {oracle}=require('../../plugin/tools/rig/e2e/j01-observer');
 const base='https://jellyfin.test/jellyfin/',userId='observer',calls=[];
 const config={look:{background:'graphite',accent:'#123456',radius:7,blur:5},heroSource:'auto'};
 const marker='<script type="application/json" id="velvetfin-config">'+JSON.stringify(config)+'</script>';
 let html='<!doctype html><title>Jellyfin</title><!--'+marker+'-->'+marker;
 const mock=t.mock.method(globalThis,'fetch',async (input,options)=>{
  const url=String(input);
  calls.push({url,accept:options.headers.Accept});
  if(url===base+'web/')return new Response(html,{headers:{'Content-Type':'text/html'}});
  if(url===base+'Users/Me')return Response.json({Id:userId});
  if(url===base+'DisplayPreferences/velvetfin?userId='+userId+'&client=velvetfin')return Response.json({CustomPrefs:{}});
  if(url===base+'Velvetfin/Settings')return Response.json({});
  return new Response('retired route',{status:404});
 });
 const result=await oracle(base,{UserId:userId,AccessToken:'fixture'});
 assert.deepEqual(result.config,config);
 assert.equal(result.look['--mq-accent-rgb'],'18 52 86');
 assert.deepEqual(calls.filter(r=>r.url===base+'web/'),[{url:base+'web/',accept:'text/html'}]);
 assert.equal(mock.mock.callCount(),4);
 const read=result.reads.find(r=>r.route==='/web/');
 assert.equal(read.body,html);
 assert.equal(read.sha256,require('node:crypto').createHash('sha256').update(html).digest('hex'));
 for(const malformed of [marker+marker,'<!--'+marker+'-->','<script type="text/plain" id="velvetfin-config">{}</script>']){
  html=malformed;
  await assert.rejects(oracle(base,{UserId:userId,AccessToken:'fixture'}),/inline Velvetfin config/);
 }
});
