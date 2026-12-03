'use strict';
const fs=require('node:fs'),path=require('node:path');

// Each process announces instrumentation before running code and writes a
// matching result at exit. A missing result is an invalid gate, never zero
// coverage silently omitted from the merge.
function readReceipts(dir){
 const files=fs.readdirSync(dir),starts=files.filter(name=>name.endsWith('.started')),
  results=files.filter(name=>name.endsWith('.json'));
 if(!starts.length)throw Error('No instrumented worker receipts');
 const expected=new Set(starts.map(name=>name.slice(0,-'.started'.length)+'.json'));
 for(const name of results)if(!expected.has(name))throw Error('Coverage output without a start receipt: '+name);
 return starts.map(name=>{
  const base=name.slice(0,-'.started'.length),match=/^(\d+)-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(base);
  if(!match)throw Error('Invalid coverage worker receipt: '+name);
  const result=base+'.json';if(!results.includes(result))throw Error('Missing completed coverage for worker: '+name);
  let start,done;try{start=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));done=JSON.parse(fs.readFileSync(path.join(dir,result),'utf8'));}
  catch(error){throw Error('Unreadable coverage worker receipt '+name+': '+error.message);}
  const pid=Number(match[1]);
  if(start?.pid!==pid||done?.pid!==pid||start?.id!==match[2]||done?.id!==match[2]||
   !done.coverage||typeof done.coverage!=='object'||Array.isArray(done.coverage))throw Error('Mismatched coverage worker receipt: '+name);
  return done.coverage;
 });
}
module.exports={readReceipts};
