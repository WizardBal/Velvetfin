/* Keep every actual authenticated recovery probe; only 503 is retried. */
'use strict';
const crypto=require('node:crypto');
async function recover({request,url,token,userId,attempts,deadline,sleep,headers,retry503=true,now=Date.now}){
 if(!headers?.authorization)throw Error('actual native probe authorization missing');
 while(now()<deadline){
  const row={url,method:'GET',startedAt:now(),tokenSha256:crypto.createHash('sha256').update(token).digest('hex'),requestHeaderSha256:Object.fromEntries(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),crypto.createHash('sha256').update(v).digest('hex')]))};attempts.push(row);
  let response,bytes;
  try{response=await request.get(url,{headers,failOnStatusCode:false,timeout:Math.max(1,Math.min(5000,deadline-now()))});row.status=response.status();bytes=await response.body();row.body={bytes:bytes.length,base64:bytes.toString('base64'),sha256:crypto.createHash('sha256').update(bytes).digest('hex')};row.finishedAt=now();}
  catch(error){row.error=String(error.message||error);row.finishedAt=now();throw error;}
  if(row.status===503&&retry503){await sleep(150);continue;}
  if(row.status!==200)throw Error('unexpected authenticated upgrade recovery status: '+row.status);
  let user;try{user=JSON.parse(bytes.toString('utf8'));}catch{throw Error('authenticated upgrade recovery returned malformed JSON');}
  if(user?.Id!==userId)throw Error('upgrade did not recover the same authenticated HTTP user');
  return{url,method:'GET',status:row.status,startedAt:row.startedAt,finishedAt:row.finishedAt,userId:user.Id,tokenSha256:crypto.createHash('sha256').update(token).digest('hex')};
 }
 throw Error('authenticated upgrade recovery did not return 200 before the deadline');
}
module.exports={recover};
