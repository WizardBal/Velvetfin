/* Real server state restored before every seed and every shrink replay. */
'use strict';
const crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const fields=['Played','PlayCount','IsFavorite','PlaybackPositionTicks','LastPlayedDate'];
function userData(item){return Object.fromEntries(fields.filter(key=>item.UserData?.[key]!==undefined).map(key=>[key,item.UserData[key]]));}
const stable=value=>JSON.stringify(value,Object.keys(value).sort());
function mismatches(user,items){
 const current=new Map(items.map(item=>[item.Id,item])),differences=[];
 for(const [itemId,expected] of Object.entries(user.items)){
  const item=current.get(itemId);if(!item){differences.push({kind:'missing-item',itemId,expected});continue;}
  const actual=userData(item);if(stable(actual)===stable(expected))continue;
  const fieldDiff=fields.filter(field=>Object.hasOwn(expected,field)!==Object.hasOwn(actual,field)||expected[field]!==actual[field]).map(field=>({field,expected:Object.hasOwn(expected,field)?{present:true,value:expected[field]}:{present:false},actual:Object.hasOwn(actual,field)?{present:true,value:actual[field]}:{present:false}}));
  differences.push({kind:'user-data',itemId,type:item.Type,name:item.Name,expected,actual,fields:fieldDiff});
 }
 for(const item of items)if(!Object.hasOwn(user.items,item.Id))differences.push({kind:'unexpected-item',itemId:item.Id,type:item.Type,name:item.Name,actual:userData(item)});
 return differences;
}
function restorationError(message,detail){const error=Error(message+': '+JSON.stringify(detail));error.rigPhase='fixture-restoration';error.restoration=detail;return error;}
async function renew(key,expectedId,{auth,api}){
 const signed=await auth(key);if(!signed?.AccessToken||!signed.User?.Id||signed.User.Id.toLowerCase()!==expectedId.toLowerCase())throw Error('Renewed fixture session returned another account: '+key);
 const creds={UserId:signed.User.Id,AccessToken:signed.AccessToken};const current=await api(creds,'GET',`/Users/${creds.UserId}`);if(current.status!==200||current.body?.Id?.toLowerCase()!==expectedId.toLowerCase())throw Error('Renewed fixture session is not valid for its expected account: '+key+' HTTP '+current.status);
 return{creds,evidence:{key,userId:creds.UserId,currentUserStatus:current.status,authenticatedAt:new Date().toISOString(),tokenSha256:crypto.createHash('sha256').update(creds.AccessToken).digest('hex')}};
}
async function capture(keys,{auth,api}){
 const users={};
 for(const key of keys){const signed=await auth(key),creds={UserId:signed.User.Id,AccessToken:signed.AccessToken};const prefs={};
  for(const namespace of ['velvetfin','marquee']){const response=await api(creds,'GET',`/DisplayPreferences/${namespace}?userId=${creds.UserId}&client=${namespace}`);if(response.status!==200)throw Error('Could not snapshot real '+namespace+' preferences');prefs[namespace]=response.body;}
  const items=await api(creds,'GET',`/Items?userId=${creds.UserId}&Recursive=true&Limit=150000&Fields=UserData`);if(items.status!==200||!Array.isArray(items.body.Items))throw Error('Could not snapshot real user data');
  users[key]={userId:creds.UserId,prefs,items:Object.fromEntries(items.body.Items.map(item=>[item.Id,userData(item)]))};
 }
 const content=JSON.stringify(users);return{users,sha256:crypto.createHash('sha256').update(content).digest('hex')};
}
async function restore(baseline,{api,auth}){
 const changes=[],sessions=[];
 for(const [key,user] of Object.entries(baseline.users)){
  const renewed=await renew(key,user.userId,{auth,api}),creds=renewed.creds;sessions.push(renewed.evidence);
  for(const [namespace,expected] of Object.entries(user.prefs)){
   const route=`/DisplayPreferences/${namespace}?userId=${creds.UserId}&client=${namespace}`;
   const actual=await api(creds,'GET',route);
   if(actual.status!==200)throw Error('State restoration read failed');
   if(!isDeepStrictEqual(actual.body.CustomPrefs,expected.CustomPrefs)){
    const response=await api(creds,'POST',route,expected);
    if(![200,204].includes(response.status))throw Error('State restoration write failed');
    changes.push({key,namespace,status:response.status});
   }
   const verified=await api(creds,'GET',route);
   if(verified.status!==200||!isDeepStrictEqual(verified.body?.CustomPrefs,expected.CustomPrefs)){
    throw restorationError('Actual server preferences did not return to the replay baseline',{baselineSha256:baseline.sha256,key,namespace,route,status:verified.status,expected:expected.CustomPrefs,actual:verified.body?.CustomPrefs});
   }
  }
  const context={baselineSha256:baseline.sha256,key,userId:creds.UserId};
  const read=async phase=>{const response=await api(creds,'GET',`/Items?userId=${creds.UserId}&Recursive=true&Limit=150000&Fields=UserData`);if(response.status!==200||!Array.isArray(response.body?.Items))throw restorationError('User data restoration read failed',{...context,phase,status:response.status,response:response.body});return response.body.Items;};
  let items=await read('initial-read'),reset=false;
  // Native UpdateUserItemData preserves LastPlayedDate for BOTH omitted and
  // explicit-null payloads. Only the native unplayed action clears that date.
  // Finish every potentially cascading reset before rereading the complete
  // fixture and restoring each exact original record, including child history.
  for(const item of items){const expected=user.items[item.Id];if(expected&&!Object.hasOwn(expected,'LastPlayedDate')&&item.UserData?.LastPlayedDate!==undefined){
   const route=`/UserPlayedItems/${item.Id}?userId=${creds.UserId}`,response=await api(creds,'DELETE',route);
   if(![200,204].includes(response.status))throw restorationError('Native user data reset failed',{...context,phase:'clear-last-played-date',itemId:item.Id,route,status:response.status,response:response.body,expected,actual:userData(item)});
   changes.push({key,item:item.Id,operation:'clear-last-played-date',status:response.status});reset=true;
  }}
  if(reset)items=await read('after-native-resets');
  for(const item of items.slice().sort((a,b)=>Number(!!a.IsFolder)-Number(!!b.IsFolder))){const expected=user.items[item.Id];if(expected&&stable(userData(item))!==stable(expected)){const response=await api(creds,'POST',`/UserItems/${item.Id}/UserData?userId=${creds.UserId}`,expected);if(![200,204].includes(response.status))throw restorationError('User data restoration write failed',{...context,phase:'restore-fields',itemId:item.Id,status:response.status,response:response.body,expected,actual:userData(item)});changes.push({key,item:item.Id,operation:'restore-fields',status:response.status});}}
  const differences=mismatches(user,await read('verification'));if(differences.length)throw restorationError('Actual server user data did not return to the replay baseline',{...context,phase:'verification',mismatches:differences,changes:changes.filter(change=>change.key===key)});
 }
 return{baselineSha256:baseline.sha256,changes,sessions,verified:true};
}
module.exports={capture,restore,renew};
