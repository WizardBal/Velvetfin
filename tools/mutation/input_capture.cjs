'use strict';
// Snapshot sandbox-local test tooling, not the three intentionally mutated sources.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function walk(directory){
 return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
  const file=path.join(directory,entry.name);
  if(entry.isSymbolicLink())throw Error('unexpected input symlink: '+file);
  return entry.isDirectory()?walk(file):entry.isFile()?[file]:[];
 });
}
// Read only the sandbox's shipped Python tools. Skip dependency trees, caches,
// generated output, and private/hidden paths before descending into them.
function pythonTools(directory){
 const excluded=new Set(['node_modules','__pycache__','build','dist','bin','obj','output','outputs','coverage','venv','private','secrets']);
 return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
  if(entry.name.startsWith('.')||excluded.has(entry.name.toLowerCase()))return [];
  const file=path.join(directory,entry.name);
  if(entry.isSymbolicLink())throw Error('unexpected Python tool symlink: '+file);
  return entry.isDirectory()?pythonTools(file):entry.isFile()&&entry.name.endsWith('.py')?[file]:[];
 });
}
function capture(root,releaseRoot,runtime,tests){
 const tools=path.join(root,'tools'),e2e=path.join(root,'plugin/tools/rig/e2e');
 const top=fs.readdirSync(tools,{withFileTypes:true}).filter(entry=>entry.isFile()&&/\.(?:[cm]?js|json)$/.test(entry.name)).map(entry=>path.join(tools,entry.name));
 const unitRoot=path.join(root,'tests/unit');
 const unit=fs.existsSync(unitRoot)?walk(unitRoot).filter(file=>/\.(?:[cm]?js|json)$/.test(file)):[];
 const rig=walk(e2e).filter(file=>/\.(?:[cm]?js|json)$/.test(file));
 const browser=walk(path.join(tools,'browser')).filter(file=>/\.(?:[cm]?js|json|html|svg)$/.test(file));
 const fixtures=['jellyfin','performance'].flatMap(name=>walk(path.join(tools,'fixtures',name)));
 const mutation=['test_js.cjs','input_capture.cjs','runtime_provision.cjs','vm_bootstrap.cjs','selection.cjs','assertion_reporter.cjs','fail_fast.cjs'].map(name=>path.join(tools,'mutation',name));
 const bootInputs=['package.json','package-lock.json','tools/perf/budgets.json'].map(name=>path.join(root,name));
 const inputs=[...bootInputs,...runtime,...tests,...top,...unit,...rig,...browser,...fixtures,...mutation,...pythonTools(tools),...['package.json','package-lock.json'].map(name=>path.join(tools,'test-deps',name))];
 const hashes={};for(const file of inputs){
  const relative=path.relative(releaseRoot,file).replace(/\\/g,'/');
  if(relative.startsWith('../')||path.isAbsolute(relative))throw Error('Mutation input snapshot escapes release root');
  hashes[relative]=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 }
 return hashes;
}
module.exports={capture};
