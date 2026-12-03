'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {main}=require('../../plugin/tools/rig/e2e/test-native-auth-windows.cjs');
const {logout,verifyAccountPreferenceCache}=require('../../plugin/tools/rig/e2e/run');

test('failed native login and logout close their exception windows',async()=>{
    await main();
});

test('the account-switch proof rejects a stale in-memory or persisted preference cache',()=>{
    const active={rowsOff:['gems'],look:{accent:'#3584e4'}};
    const saved={CustomPrefs:{rowsOff:'gems',look:'{"accent":"#3584e4"}'}};
    const observation={actor:'second',loadedFor:'second',serverId:'server',active,
        stored:{version:1,userId:'second',serverId:'server',values:active}};
    verifyAccountPreferenceCache(observation,'second',saved);
    assert.throws(()=>verifyAccountPreferenceCache({...observation,loadedFor:'first'},'second',saved),/active preferences do not belong/);
    assert.throws(()=>verifyAccountPreferenceCache({...observation,active:{...active,rowsOff:['decades']}},'second',saved),/server feed preferences/);
    const wrongOwner={...observation.stored,userId:'first'};
    assert.throws(()=>verifyAccountPreferenceCache({...observation,stored:wrongOwner},'second',saved),/device cache belongs to another account/);
    const wrongAccent={...observation.stored,values:{...active,look:{accent:'#26a269'}}};
    assert.throws(()=>verifyAccountPreferenceCache({...observation,stored:wrongAccent},'second',saved),/server accent/);
});

test('native switch restores the account menu from authenticated login history',async()=>{
    const base='http://127.0.0.1:8197/jellyfin',actor='a'.repeat(32);
    const entry=base+'/web/#/login?url=%2Fhome',home=base+'/web/#/home';
    function fixture({url=entry,userId=actor,formVisible=true,formReadyAfterWait=false,
        moveAfterWait=false,newDocumentAfterWait=false,userAfterWait=userId}={}){
        let location=new URL(url),revoked=false,timeOrigin=100,shown=formVisible,currentUser=userId;
        const steps=[];
        const browser=(fn,args=[])=>vm.runInNewContext(`(${fn.toString()})(...args)`,{
            args,location,performance:{timeOrigin},window:{ApiClient:{getCurrentUserId:()=>currentUser,serverId:()=> 'fixture-server'}},
            localStorage:{getItem:()=>JSON.stringify({Servers:revoked?[]:[{UserId:currentUser,AccessToken:'fixture-token'}]})},
            document:{querySelectorAll:selector=>selector.includes('#loginPage')&&shown?[{getClientRects:()=>[{}]}]:[]},
            getComputedStyle:()=>({visibility:'visible'}),
        });
        const account={
            async waitFor(){assert.equal(location.href,home,'native account menu only exists on the authenticated Home route');},
            async click(){steps.push('open account');}
        };
        const signOut={
            async waitFor(){},
            async click(){steps.push('sign out');revoked=true;location=new URL(entry);}
        };
        const page={
            raw:{locator(selector){
                if(selector.startsWith('.headerUserButton'))return {last:()=>account};
                assert.match(selector,/^\.btnLogout/);
                return {filter:()=>({last:()=>signOut})};
            }},
            evaluate:async fn=>browser(fn),
            async navigate(target){
                assert(!this.expectedNativeWindows?.length,'login history recovery runs before the logout diagnostics window');
                steps.push('restore native Home');
                location=new URL(target);
            },
            async waitFor(fn,_opts,...args){
                if(revoked)return;
                assert(!this.expectedNativeWindows?.length,'form readiness precedes the logout window');
                const initial=browser(fn,args);
                if(initial)return initial;
                shown=formReadyAfterWait;
                if(moveAfterWait)location=new URL(home);
                if(newDocumentAfterWait)timeOrigin++;
                currentUser=userAfterWait;
                const ready=browser(fn,args);
                assert(ready,'native login form never became eligible');
                return ready;
            },
            async captureInitiators(){}
        };
        return {page,steps};
    }
    const normal=fixture({url:home});
    await logout(normal.page,{nativeOnly:true,base,expectedUserId:actor});
    assert.deepEqual(normal.steps,['open account','sign out']);
    const fromHistory=fixture();
    await logout(fromHistory.page,{nativeOnly:true,base,expectedUserId:actor});
    assert.deepEqual(fromHistory.steps,['restore native Home','open account','sign out']);
    assert.equal(fromHistory.page.nativeAuthenticationActions[0].remainingTokenSha256,null);
    const reloaded=fixture({formVisible:false,formReadyAfterWait:true});
    await logout(reloaded.page,{nativeOnly:true,base,expectedUserId:actor});
    assert.deepEqual(reloaded.steps,['restore native Home','open account','sign out']);
    for(const options of [
        {url:entry.replace(':8197',':8198')},
        {url:entry.replace('/web/','/other/')},
        {url:entry.replace('#/login','#/detail')},
        {formVisible:false},
        {userId:'b'.repeat(32)},
        {formVisible:false,formReadyAfterWait:true,moveAfterWait:true},
        {formVisible:false,formReadyAfterWait:true,newDocumentAfterWait:true},
        {formVisible:false,formReadyAfterWait:true,userAfterWait:'b'.repeat(32)},
    ]){
        const wrong=fixture(options);
        await assert.rejects(logout(wrong.page,{nativeOnly:true,base,expectedUserId:actor}));
        assert.deepEqual(wrong.steps,[]);
    }
});
