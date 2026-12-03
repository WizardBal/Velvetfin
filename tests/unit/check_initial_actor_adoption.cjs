'use strict';
// Native runs198/205 reproduce both failures before the first account tick.
// proves: VF-0374, VF-0383
require('../../tools/test_initial_details_customize.cjs');
require('../../tools/test_initial_details_modal.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

for(const change of ['client','server','signout'])test('initial Details Customize cannot retain an obsolete '+change+' actor',async t=>{
 const f=await runtime(t,{initialUser:null});f.setUser('viewer');await f.Customize.show();const panel=f.document.querySelector('.mqx-panel');assert(panel?.isConnected);
 if(change==='client')f.w.ApiClient={...f.client};else if(change==='server')f.client.serverId=()=> 'replacement-server';else f.setUser(null);
 for(const tick of f.intervals)tick();await f.flush();assert(!panel.isConnected);
});

for(const stale of ['home','panel','modal'])test('initial adoption rejects a stale '+stale+' even beside a current-person Home',async t=>{
 const f=await runtime(t,{home:true,initialUser:null});f.setUser('viewer');await f.advance(250);await f.flush();const root=f.Home.root;assert(root?.isConnected);
 if(stale==='home')root._mqActor=null;
 if(stale==='panel'){await f.Customize.show();f.Customize.actor=null;}
 if(stale==='modal'){
  const overlay=f.document.createElement('div'),panel=f.document.createElement('div'),opener=f.document.createElement('button'),page=f.document.createElement('div');page._mqDetailActor=null;page.append(overlay,opener);overlay.append(panel);f.document.body.append(page);
  f.Details.modal={page,panel,overlay,opener,parent:page,next:null,inert:[],cleanup(){}};
 }
 for(const tick of f.intervals)tick();await f.flush();assert(!root.isConnected,'An unowned surface must trigger the normal actor cleanup');assert.equal(f.Details.modal,null);assert(!f.Customize.open);
});
