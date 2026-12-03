/* Verify actual native uploads and the compatibility task against owned Jellyfin. */
'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {sleep}=require('./playwright');

const guid='7ec9b8b8-51c5-4462-bad0-63ba142c905e';
const taskKey='VelvetfinEnglishLogos';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

async function runLogos(page,base,evidence){
 const arg=name=>process.argv[process.argv.indexOf('--'+name)+1];
 const data=path.dirname(arg('identity-file'));
 const person=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users.admin;
 const taskRequests=[];evidence.server.taskRequests=taskRequests;
 async function request(method,route,body,token,contentType='application/json'){
  const startedAt=Date.now();
  const auth=token?', Token="'+token+'"':'';
  const response=await fetch(new URL(route.replace(/^\//,''),base.endsWith('/')?base:base+'/'),{
   method,headers:{'Content-Type':contentType,Authorization:'MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="rig-logos", Version="1.0"'+auth},
   body:body===undefined?undefined:contentType==='application/json'?JSON.stringify(body):body
  });
  const text=await response.text();
  taskRequests.push({method,route,status:response.status,startedAt,at:Date.now(),identity:token?'rig-admin':'authentication'});
  assert(response.ok,method+' '+route+' returned '+response.status);
  return text?JSON.parse(text):null;
 }
 const auth=await request('POST','/Users/AuthenticateByName',{Username:person.Name,Pw:person.Password});
 const api=(method,route,body,contentType)=>request(method,route,body,auth.AccessToken,contentType);
 const configuration='/Plugins/'+guid+'/Configuration';
 const fixture='/VelvetfinTestProvider/fixture';
 const original=await api('GET',configuration);
 const movies=(await api('GET','/Items?userId='+auth.User.Id+'&IncludeItemTypes=Movie&Recursive=true&Limit=4')).Items;
 const ids=movies.map(item=>item.Id.replaceAll('-','').toLowerCase());
 assert(ids.length===4&&new Set(ids).size===4&&ids.every(id=>/^[a-f0-9]{32}$/.test(id)),'J-20 requires four distinct generated movies');
 const targets=[{id:ids[0],width:800,height:310},{id:ids[1],width:499,height:101}];
 const provider={images:[{language:'ja',width:800,height:310},{language:'en',width:1200,height:400}]};
 const entry=target=>({...target,provider});
 const get=()=>api('GET',fixture+'?ids='+targets.map(target=>target.id).join(','));
 const setup=plan=>api('POST',fixture,plan);
 const logos=async id=>(await api('GET','/Items/'+id+'/Images')).filter(image=>image.ImageType==='Logo');
 const stateFolder=path.join(data,'data','velvetfin');

 async function snapshot(){
  const saved=await get();
  const metadata={};
  for(const {id} of targets) metadata[id]=await logos(id);
  const state=fs.readFileSync(path.join(stateFolder,'english-logos.json'));
  return{...saved,metadata,stateBytes:{base64:state.toString('base64'),sha256:sha(state)},at:Date.now()};
 }

 try{
  const enabled={...original,EnglishLogos:true,EnglishLogosSkipLibraries:''};
  await api('POST',configuration,enabled);
  assert.equal((await api('GET',configuration)).EnglishLogos,true,'legacy enabled setting did not survive readback');
  const seeded=await setup({items:[...targets.map(entry),{id:ids[3],width:499,height:101}]});
  const tone=await api('POST',fixture+'/tone',{items:[{id:ids[2],tone:'dark'}]});
  const sources=[tone.items[0].image.path,seeded.items.find(item=>item.id===ids[3]).image.path];
  const uploads=[];
  for(const [index,target] of targets.entries()){
   const data=fs.readFileSync(sources[index]),base64=data.toString('base64');
   await api('POST','/Items/'+target.id+'/Images/Logo',base64,'image/png');
   const upload=taskRequests.at(-1);
   assert.equal(upload.status,204,'native admin logo upload failed');
   uploads.push({...target,base64,sha256:sha(data),request:upload});
  }
  const saved=await get();
  const legacy={};
  for(const {id,sha256} of uploads){
   const item=saved.items.find(row=>row.id===id);
   assert(item&&!item.IsLocked&&/[\\/]metadata[\\/]library[\\/]/i.test(item.image.path),'native upload did not use Jellyfin metadata');
   assert.equal(item.image.sha256,sha256,'the stored native upload differs from the exact input');
   legacy[id]={Stamp:item.stamp,Result:'text',Checked:'2000-01-01T00:00:00Z',HadOffers:true};
   const backups=path.join(stateFolder,'logo-backups',id);
   fs.mkdirSync(backups,{recursive:true});
   const previous=path.join(backups,'20000101T0000000000000-'+id+'.png');
   if(!fs.existsSync(previous))fs.copyFileSync(item.image.path,previous,fs.constants.COPYFILE_EXCL);
  }
  await setup({items:targets.map(target=>({...entry(target),preserveImage:true})),state:legacy});

  // Prove eligibility using the populated disposable Jellyfin provider before arming the task.
  const offerRoute='/Items/'+targets[0].id+'/RemoteImages?Type=Logo&IncludeAllLanguages=true';
  const response=await api('GET',offerRoute);
  const offers={request:taskRequests.at(-1),images:response.Images.filter(row=>row.ProviderName==='Velvetfin Test Provider')};
  assert(offers.images.some(row=>row.Language==='ja'&&row.Width===800&&row.Height===310)&&
   offers.images.some(row=>row.Language==='en'&&row.Width===1200&&row.Height===400),'missing real matching and English provider offers');

  const tasks=(await api('GET','/ScheduledTasks')).filter(task=>task.Key===taskKey);
  assert.equal(tasks.length,1,'installed compatibility task must have one stable key');
  const taskRoute='/ScheduledTasks/'+tasks[0].Id;
  const previous=await api('GET',taskRoute);
  const before=await snapshot();
  for(const {id,width,height} of targets){
   const [logo]=before.metadata[id];
   assert(before.metadata[id].length===1&&logo.Width===width&&logo.Height===height,'native uploaded logo dimensions differ');
  }
  assert.deepEqual(before.state,legacy,'legacy task records did not survive fixture readback');
  const startRoute='/ScheduledTasks/Running/'+previous.Id;
  await api('POST',startRoute);
  const start=taskRequests.at(-1);
  const deadline=Date.now()+90000;
  let completed;
  do{
   await sleep(100);
   completed=await api('GET',taskRoute);
   if(completed.State==='Idle'&&completed.LastExecutionResult?.EndTimeUtc!==previous.LastExecutionResult?.EndTimeUtc)break;
  }while(Date.now()<deadline);
  const completion=taskRequests.at(-1);
  assert(completed.State==='Idle'&&completed.LastExecutionResult?.Status==='Completed'&&
   completed.LastExecutionResult.EndTimeUtc!==previous.LastExecutionResult?.EndTimeUtc,'a new compatibility task execution did not complete');
  const after=await snapshot();
  evidence.server.logoPreservation={uploads,offers,task:{previous,start,completed,completion},before,after};
  assert.deepEqual(after.items,before.items,'compatibility task changed native artwork or historical backups');
  assert.deepEqual(after.metadata,before.metadata,'compatibility task changed native logo metadata');
  assert.deepEqual(after.stateBytes,before.stateBytes,'compatibility task changed legacy state bytes');
  assert.deepEqual(after.calls,before.calls,'compatibility task contacted the provider');
  assert.deepEqual(previous.Triggers,[],'compatibility task still has a schedule on a fresh server');
  assert.deepEqual(completed.Triggers,[],'manual execution added a schedule');
  const settings=await api('GET','/Velvetfin/Settings');
  evidence.server.logoPreservation.settings={request:taskRequests.at(-1),textTitles:settings.textTitles};
  assert.deepEqual(settings.textTitles,[],'legacy text-title records still suppress artwork');
  // proves: VF-0012
  evidence.behaviorIds=[...new Set([...(evidence.behaviorIds||[]),'VF-0012'])];
 }finally{
  await api('POST',configuration,original);
  assert.deepEqual(await api('GET',configuration),original,'logo fixture did not restore the original plugin configuration');
 }
}

module.exports={runLogos};
