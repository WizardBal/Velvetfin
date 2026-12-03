'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const adult='a'.repeat(32),child='b'.repeat(32),third='c'.repeat(32),server='d'.repeat(32),token=value=>value.repeat(64),base='http://127.0.0.1:8197/jellyfin/';
const request=(at,id,kind='query')=>({at,method:'GET',url:kind==='path'?base+'Users/'+id+'/Views':base+'DisplayPreferences/usersettings?userId='+id+'&client=emby'});
const signOut=(start,end,user,key)=>({kind:'sign-out',start,completedAt:end,completed:true,userId:user,tokenSha256:token(key),nativeBefore:{uid:user,serverId:server},remainingUserId:null,remainingTokenSha256:null});
const signIn=(start,end,user,key)=>({kind:'sign-in',start,completedAt:end,completed:true,userId:user,serverId:server,tokenSha256:token(key),nativeIdentity:{uid:user,userId:user,serverId:server}});
function fixture(){return{initialUserId:adult,initialTokenSha256:token('1'),childUserId:child,serverId:server,startAt:100,endAt:500,actions:[signOut(120,150,adult,'1'),signIn(150,210,child,'2'),signOut(300,330,child,'2'),signIn(330,400,adult,'3')],requests:[request(110,adult),request(180,child),request(250,child,'path'),request(310,child),request(350,adult),request(450,adult,'path')]};}
const evaluate=data=>require('../../plugin/tools/rig/e2e/j12-account-phases').errors(data);
test('J12 accepts each actual account in its own completed action phase',()=>{assert.deepEqual(evaluate(fixture()),[]);});
test('J12 rejects wrong query/path actor, third user, late previous actor, and unknown request time',()=>{
 for(const mutate of [x=>x.requests[1]=request(180,adult),x=>x.requests[2]=request(250,adult,'path'),x=>x.requests[4]=request(350,child),x=>x.requests[5]=request(450,third,'path'),x=>x.requests[2].url+='?userId='+adult,x=>delete x.requests[1].at]){const x=fixture();mutate(x);assert(evaluate(x).length);}
});
test('J12 rejects incomplete, foreign, reordered, overlapping, or ambiguous native actions',()=>{
 for(const mutate of [x=>x.actions[1].completed=false,x=>x.actions[1].nativeIdentity.uid=third,x=>x.actions[1].serverId=third,x=>x.actions[2].userId=third,x=>x.actions[2].start=200,x=>x.actions[3].start=320,x=>x.actions.push({...x.actions[1]}),x=>x.actions[0].tokenSha256=token('4'),x=>x.actions[3].tokenSha256=x.actions[1].tokenSha256]){const x=fixture();mutate(x);assert(evaluate(x).length);}
});
