'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Page}=require('../../plugin/tools/rig/e2e/playwright');

function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function makePage(waitForFunction){const raw=new EventEmitter();raw.waitForFunction=waitForFunction;return new Page(raw,{},[]);}

test('waitFor propagates a timeout before a handle exists and retains default options',async()=>{
 const error=new Error('timeout');let calls=0;
 const page=makePage(async (_evaluate,_input,options)=>{calls++;assert.deepEqual(options,{timeout:20000,polling:100});throw error;});
 await assert.rejects(page.waitFor(()=>false),actual=>actual===error);assert.equal(calls,1);
});

const {within}=require('../../tools/test_support.cjs');
function controlledTimer(t){
 let callback,cleared=0;const handle={};
 t.mock.method(globalThis,'setTimeout',(fn,ms)=>{assert.equal(ms,25);callback=fn;return handle;});
 t.mock.method(globalThis,'clearTimeout',actual=>{assert.strictEqual(actual,handle);cleared++;});
 return {fire:()=>callback(),cleared:()=>cleared};
}
test('within preserves rejection identity and clears its deadline',async t=>{
 const timer=controlledTimer(t),error=Error('original');
 await assert.rejects(within(Promise.reject(error),25,'rejection'),actual=>actual===error);assert.equal(timer.cleared(),1);
});
test('within reports its timeout and handles a later rejection',async t=>{
 const timer=controlledTimer(t),pending=deferred(),result=within(pending.promise,25,'waiting for signal');
 timer.fire();await assert.rejects(result,/waiting for signal \(timed out after 25 ms\)/);assert.equal(timer.cleared(),1);
 pending.reject(Error('late failure'));await Promise.resolve();assert.equal(timer.cleared(),1);
});
