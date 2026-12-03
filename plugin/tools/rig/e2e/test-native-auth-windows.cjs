'use strict';
const assert=require('node:assert/strict');
const {signIn,logout,expectedNative}=require('./run');

async function main(){
    const loginFailure=new Error('navigation failed');
    const loginPage={navigate:async()=>{throw loginFailure;}};
    await assert.rejects(signIn(loginPage,'http://127.0.0.1:8197/','user','password'),error=>error===loginFailure);
    const auth=loginPage.expectedNativeAuthWindows[0];
    assert(Number.isFinite(auth.end));
    assert(auth.end>=auth.start);
    assert.equal(loginPage.nativeAuthenticationActions[0].completed,false);
    const socket={at:auth.end+1,text:"WebSocket connection to 'ws://127.0.0.1:8197/socket' failed: Error during WebSocket handshake: Unexpected response code: 403",url:'http://127.0.0.1:8197/web/node_modules.%40jellyfin.sdk.bundle.js?abc'};
    assert.equal(expectedNative(loginPage,socket),false);

    const logoutFailure=new Error('user menu failed');
    const logoutPage={raw:{locator:()=>({last:()=>({waitFor:async()=>{throw logoutFailure;}})})}};
    await assert.rejects(logout(logoutPage),error=>error===logoutFailure);
    const signout=logoutPage.expectedNativeWindows[0];
    assert(Number.isFinite(signout.end));
    assert(signout.end>=signout.start);
    assert.equal(logoutPage.nativeAuthenticationActions[0].completed,false);
    const late={at:signout.end+1,status:401,url:'http://127.0.0.1:8197/UserViews',text:'Failed to load resource: the server responded with a status of 401'};
    logoutPage.nativeTraffic=[{url:late.url,status:401,stack:'node_modules.axios.bundle.js'}];
    assert.equal(expectedNative(logoutPage,late),false);
    console.log('native auth failure windows close without suppressing errors');
}
module.exports={main};
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
