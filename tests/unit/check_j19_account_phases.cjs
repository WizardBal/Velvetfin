'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const user='a'.repeat(32),admin='b'.repeat(32),server='c'.repeat(32),token=n=>String(n).repeat(64);
const signout=(start,id,n)=>({kind:'sign-out',start,completedAt:start+10,completed:true,userId:id,tokenSha256:token(n),nativeBefore:{uid:id,serverId:server},remainingUserId:null,remainingTokenSha256:null});
const signin=(start,id,n)=>({kind:'sign-in',start,completedAt:start+10,completed:true,userId:id,serverId:server,tokenSha256:token(n),nativeIdentity:{uid:id,userId:id,serverId:server}});
const request=(at,id)=>({at,method:'GET',url:'http://localhost/jellyfin/DisplayPreferences/usersettings?userId='+id});
function fixture(){return {initialUserId:user,adminUserId:admin,serverId:server,initialTokenSha256:token(1),startAt:90,endAt:300,actions:[signout(100,user,1),signin(110,admin,2),signout(140,admin,2),signin(150,user,3),signout(180,user,3),signin(190,admin,4),signout(220,admin,4),signin(230,user,5)],requests:[request(95,user),request(115,admin),request(155,user),request(195,admin),request(235,user)]};}
const evaluate=x=>require('../../plugin/tools/rig/e2e/j19-account-phases').errors(x);
test('J19 accepts only the owned actor in each completed native account phase',()=>{assert.deepEqual(evaluate(fixture()),[]);});
test('J19 rejects old or third actor and incomplete, overlapping, foreign, or reused sessions',()=>{for(const mutate of [x=>x.requests[1]=request(115,user),x=>x.requests[2]=request(155,admin),x=>x.requests[3]=request(195,'d'.repeat(32)),x=>x.actions[1].completed=false,x=>x.actions[3].nativeIdentity.uid=admin,x=>x.actions[4].start=155,x=>x.actions[5].tokenSha256=x.actions[1].tokenSha256,x=>x.actions.pop()]){const data=fixture();mutate(data);assert(evaluate(data).length);}});
