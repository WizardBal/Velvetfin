const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process');
function runFailFast(command,args,{cwd,env,selectedFiles,proofPath,context={}}){
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd,env,windowsHide:true});let stdout='',stderr='',pending='',assertion=null,cleaning=false,infrastructureFailure=null;
  const allowed=new Set(selectedFiles.map(file=>path.resolve(file)));
  function stopOwnedTree(){
   if(cleaning||child.exitCode!==null||child.signalCode!==null)return;
   cleaning=true;
   // This live child handle was created immediately above by this invocation.
   if(process.platform==='win32')spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
   else child.kill('SIGTERM');
  }
  child.stdout.on('data',chunk=>{
   const value=String(chunk);stdout+=value;pending+=value;
   if(stdout.length+stderr.length>16*1024*1024){infrastructureFailure='Mutation test output exceeded its bounded capture';stopOwnedTree();return;}
   let index;while((index=pending.indexOf('\n'))>=0){
    const line=pending.slice(0,index);pending=pending.slice(index+1);
    if(assertion||!line.startsWith('VF_MUTATION_ASSERTION '))continue;
    try{
     const observed=JSON.parse(line.slice('VF_MUTATION_ASSERTION '.length));
     if(observed.code!=='ERR_ASSERTION'||!observed.name||!Number.isInteger(observed.line)||!allowed.has(path.resolve(observed.file)))continue;
     assertion=observed;fs.mkdirSync(path.dirname(proofPath),{recursive:true});
     fs.writeFileSync(proofPath,JSON.stringify({assertion,selectedFiles,pid:child.pid,...context,reason:'A real named Node assertion already killed this mutant; remaining selected tests are unnecessary.'},null,2)+'\n');
     stopOwnedTree();
    }catch{}
   }
  });
  child.stderr.on('data',chunk=>{stderr+=String(chunk);if(stdout.length+stderr.length>16*1024*1024){infrastructureFailure='Mutation test output exceeded its bounded capture';stopOwnedTree();}});
  child.once('error',reject);
  child.once('close',(code,signal)=>resolve({status:infrastructureFailure?null:assertion?1:code,signal,stdout,stderr,assertion,infrastructureFailure}));
 });
}
module.exports={runFailFast};
