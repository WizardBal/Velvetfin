const {within}=require('../../tools/test_support.cjs');
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process');
const {readReceipts}=require('../../tools/coverage_accounting.cjs');
const base=path.resolve(__dirname,'../../.test-results'),instrument=path.resolve(__dirname,'../../tools/instrument.cjs');
function fixture(t){
 fs.mkdirSync(base,{recursive:true});const dir=fs.mkdtempSync(path.join(base,'coverage-accounting-'));
 t.after(()=>{const actual=fs.realpathSync(dir),parent=fs.realpathSync(base);
  if(path.dirname(actual)!==parent||!path.basename(actual).startsWith('coverage-accounting-'))throw Error('Unexpected coverage test path');
  fs.rmSync(actual,{recursive:true,force:true});});return dir;
}
const script=`const vm=require('node:vm'),c=require(${JSON.stringify(instrument)});
 const context=vm.createContext({});const source=c.instrument('globalThis.answer = 42;', 'coverage-fixture.js');
 vm.runInContext(source,context);c.collect(context);`;
function options(dir){return {env:{...process.env,VELVETFIN_AST_COVERAGE:dir},encoding:'utf8'};}

test('coverage accounting merges a completed real instrumented process',t=>{
 const dir=fixture(t),run=spawnSync(process.execPath,['-e',script],options(dir));
 assert.equal(run.status,0,run.stderr);const rows=readReceipts(dir);assert.equal(rows.length,1);
 const coverage=Object.values(rows[0]);assert.equal(coverage.length,1);
 assert(Object.values(coverage[0].s).some(count=>count>0),'executed statement is retained');
});

test('a killed instrumented process leaves an incomplete receipt and blocks coverage',async t=>{
 const dir=fixture(t),child=spawn(process.execPath,['-e',script+"process.stdout.write('ready');setInterval(()=>{},1000);"],{...options(dir),stdio:['ignore','pipe','pipe']});
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
 let stderr='';child.stderr.on('data',chunk=>stderr+=chunk);
 await within(new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('error',reject);child.once('exit',()=>reject(Error('child exited before ready: '+stderr)));}),10000,'Waiting for coverage child ready');
 const done=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGKILL');await within(done,10000,'Waiting for coverage child exit');
 assert.throws(()=>readReceipts(dir),/Missing completed coverage/);
});

test('missing, orphaned, malformed and mismatched receipt data fail closed',t=>{
 const dir=fixture(t);assert.throws(()=>readReceipts(dir),/No instrumented worker receipts/);
 const run=spawnSync(process.execPath,['-e',script],options(dir));assert.equal(run.status,0,run.stderr);
 const files=fs.readdirSync(dir),output=files.find(name=>name.endsWith('.json')),marker=files.find(name=>name.endsWith('.started'));
 const original=fs.readFileSync(path.join(dir,output),'utf8');
 fs.writeFileSync(path.join(dir,output),'{');assert.throws(()=>readReceipts(dir),/Unreadable/);
 const value=JSON.parse(original);value.pid++;fs.writeFileSync(path.join(dir,output),JSON.stringify(value));assert.throws(()=>readReceipts(dir),/Mismatched/);
 fs.writeFileSync(path.join(dir,output),original);fs.rmSync(path.join(dir,marker));
 fs.writeFileSync(path.join(dir,'123-7b1424b0-77c5-4354-aaba-7af9c76b33b4.started'),JSON.stringify({pid:123,id:'7b1424b0-77c5-4354-aaba-7af9c76b33b4'}));
 assert.throws(()=>readReceipts(dir),/without a start receipt/);
});
