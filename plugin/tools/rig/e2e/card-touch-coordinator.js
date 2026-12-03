'use strict';
// Run both lanes in one disposable Jellyfin rig, with separate browsers and receipts.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
function options(argv){const get=name=>{const i=argv.indexOf('--'+name);if(i<0||!argv[i+1]||argv[i+1].startsWith('--'))throw Error('Missing --'+name);return argv[i+1];};const base=get('base'),url=new URL(base);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Requires loopback rig');return {base,user:get('user'),password:get('password'),output:path.resolve(get('output')),engine:get('engine')};}
function plans(opts,dir=__dirname){return [
 {name:'desktop',script:path.join(dir,'card-size-artwork-native.js'),layout:'desktop',proof:'card-size-artwork-proof.json'},
 {name:'mobile',script:path.join(dir,'touch-preview-native.js'),layout:'mobile',proof:'touch-preview.json'}
 ].map(p=>({...p,output:path.join(opts.output,p.name),args:['--base',opts.base,'--user',opts.user,'--password',opts.password,'--engine',opts.engine,'--layout',p.layout,'--output',path.join(opts.output,p.name),'--pid-file',path.join(opts.output,p.name,'browser.pid')]}));}
function run(opts,{spawn=spawnSync,filesystem=fs,execPath=process.execPath,dir=__dirname,env=process.env}={}){
 if(!env.VELVETFIN_RIG_RUN)throw Error('Requires disposable rig');const lanes=plans(opts,dir),receiptPath=path.join(opts.output,'desktop-mobile-proof.json');
 for(const target of [receiptPath,...lanes.map(p=>p.output)])if(filesystem.existsSync(target))throw Error('Refusing existing coordinator output: '+target);
 filesystem.mkdirSync(opts.output,{recursive:true});for(const p of lanes)filesystem.mkdirSync(p.output);const results=[];
 for(const p of lanes){
  const proofPath=path.join(p.output,p.proof);let result;
  try{result=spawn(execPath,[p.script,...p.args],{env,stdio:'inherit',shell:false});}catch(error){result={status:null,error};}
  let proof=null,proofError=null;try{proof=JSON.parse(filesystem.readFileSync(proofPath,'utf8'));}catch(error){proofError=String(error.message||error);}
  results.push({name:p.name,layout:p.layout,exitCode:result.status,signal:result.signal||null,error:result.error?String(result.error.message||result.error):null,proof:p.proof,proofPassed:proof?.passed===true,proofError});
 }
 const receipt={passed:results.every(r=>r.exitCode===0&&!r.signal&&!r.error&&r.proofPassed),results};filesystem.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});return receipt;
}
if(require.main===module){try{const receipt=run(options(process.argv.slice(2)));if(!receipt.passed)process.exitCode=1;}catch(error){console.error(error);process.exitCode=1;}}
module.exports={options,plans,run};
