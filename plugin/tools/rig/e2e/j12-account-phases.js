/* J12 validates each request against the account active in its observed
 * native transition phase. It makes no claim about unobserved request tokens. */
'use strict';
const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
function errors(data){
 const errors=[],need=(value,message)=>{if(!value)errors.push(message);},finite=Number.isFinite;
 try{
  const adult=norm(data.initialUserId),child=norm(data.childUserId),server=norm(data.serverId),actions=data.actions,requests=data.requests;
  need(/^[a-f0-9]{32}$/.test(adult)&&/^[a-f0-9]{32}$/.test(child)&&adult!==child&&/^[a-f0-9]{32}$/.test(server),'owned adult/child/server identities missing');
  need(finite(data.startAt)&&finite(data.endAt)&&data.startAt<=data.endAt,'phase boundaries missing');
  if(!Array.isArray(actions)||actions.length!==4||!Array.isArray(requests))return errors.concat('complete action/request ledger missing');
  const expected=[['sign-out',adult],['sign-in',child],['sign-out',child],['sign-in',adult]];
  actions.forEach((action,i)=>{const [kind,actor]=expected[i],identity=kind==='sign-in'?action.nativeIdentity:action.nativeBefore;need(action.kind===kind&&action.completed===true&&norm(action.userId)===actor&&norm(identity?.uid)===actor&&norm(identity?.serverId)===server,'native action identity differs: '+i);if(kind==='sign-in')need(norm(action.serverId)===server&&norm(identity?.userId)===actor,'native sign-in identity differs: '+i);else need(action.remainingUserId===null&&action.remainingTokenSha256===null,'native sign-out did not clear identity: '+i);need(finite(action.start)&&finite(action.completedAt)&&data.startAt<=action.start&&action.start<action.completedAt&&action.completedAt<=data.endAt&&(i===0||actions[i-1].completedAt<=action.start),'native action timing invalid: '+i);need(/^[a-f0-9]{64}$/.test(action.tokenSha256||''),'native action token hash missing: '+i);});
  need(actions[0].tokenSha256===data.initialTokenSha256&&actions[1].tokenSha256===actions[2].tokenSha256&&new Set([actions[0].tokenSha256,actions[1].tokenSha256,actions[3].tokenSha256]).size===3,'native session token transitions differ');
  if(errors.length)return errors;
  for(const [index,row]of requests.entries()){
   if(!finite(row.at)||row.at<data.startAt||row.at>data.endAt){errors.push('request timing outside account phase: '+index);continue;}
   let url;try{url=new URL(row.url);}catch{errors.push('request URL malformed: '+index);continue;}
   const ids=[...url.searchParams].filter(([key])=>key.toLowerCase()==='userid').map(([,value])=>norm(value));const pathId=url.pathname.match(/\/Users\/([a-f0-9-]{32,36})(?:\/|$)/i)?.[1];if(pathId)ids.push(norm(pathId));
   if(ids.length>1&&new Set(ids).size!==1||ids.some(id=>!/^[a-f0-9]{32}$/.test(id))){errors.push('ambiguous request account identity: '+index);continue;}
   const expectedId=row.at<actions[1].start?adult:row.at<actions[3].start?child:adult;if(ids.some(id=>id!==expectedId))errors.push('request carries another account identity in phase: '+index+' '+url.origin+url.pathname);
  }
 }catch{errors.push('malformed J12 phase evidence');}return errors;
}
module.exports={errors};
