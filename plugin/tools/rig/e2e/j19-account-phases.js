/* Validate observed actor phases without claiming request-token provenance. */
'use strict';
const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
function errors(data){
 const issues=[],need=(ok,message)=>{if(!ok)issues.push(message);};
 try{
  const user=norm(data.initialUserId),admin=norm(data.adminUserId),server=norm(data.serverId),actions=data.actions,requests=data.requests;
  need([user,admin,server].every(x=>/^[a-f0-9]{32}$/.test(x))&&user!==admin,'owned actors/server missing');
  need(Number.isFinite(data.startAt)&&Number.isFinite(data.endAt)&&data.startAt<=data.endAt,'phase boundaries missing');
  if(!Array.isArray(actions)||actions.length!==8||!Array.isArray(requests))return issues.concat('complete action/request ledger missing');
  const actors=[user,admin,admin,user,user,admin,admin,user];
  actions.forEach((action,i)=>{const kind=i%2?'sign-in':'sign-out',actor=actors[i],identity=kind==='sign-in'?action.nativeIdentity:action.nativeBefore;need(action.kind===kind&&action.completed===true&&norm(action.userId)===actor&&norm(identity?.uid)===actor&&norm(identity?.serverId)===server,'native action identity differs: '+i);if(kind==='sign-in')need(norm(action.serverId)===server&&norm(identity?.userId)===actor,'sign-in identity differs: '+i);else need(action.remainingUserId===null&&action.remainingTokenSha256===null,'sign-out identity not cleared: '+i);need(Number.isFinite(action.start)&&Number.isFinite(action.completedAt)&&data.startAt<=action.start&&action.start<action.completedAt&&action.completedAt<=data.endAt&&(i===0||actions[i-1].completedAt<=action.start),'invalid action timing: '+i);need(/^[a-f0-9]{64}$/.test(action.tokenSha256||''),'missing token hash: '+i);});
  const tokens=actions.map(x=>x.tokenSha256);need(tokens[0]===data.initialTokenSha256&&tokens[1]===tokens[2]&&tokens[3]===tokens[4]&&tokens[5]===tokens[6]&&new Set([tokens[0],tokens[1],tokens[3],tokens[5],tokens[7]]).size===5,'session transition differs');
  if(issues.length)return issues;
  for(const [i,row] of requests.entries()){
   if(!Number.isFinite(row.at)||row.at<data.startAt||row.at>data.endAt){issues.push('request outside phase: '+i);continue;}
   let url;try{url=new URL(row.url);}catch{issues.push('invalid request URL: '+i);continue;}
   const ids=[...url.searchParams].filter(([k])=>k.toLowerCase()==='userid').map(([,v])=>norm(v)),path=url.pathname.match(/\/Users\/([a-f0-9-]{32,36})(?:\/|$)/i)?.[1];if(path)ids.push(norm(path));
   if(new Set(ids).size>1||ids.some(x=>!/^[a-f0-9]{32}$/.test(x))){issues.push('ambiguous request actor: '+i);continue;}
   const expected=row.at<actions[1].start?user:row.at<actions[3].start?admin:row.at<actions[5].start?user:row.at<actions[7].start?admin:user;
   if(ids.some(x=>x!==expected))issues.push('request actor differs in phase: '+i+' '+url.origin+url.pathname);
  }
 }catch{issues.push('malformed J19 phase evidence');}return issues;
}
module.exports={errors};
