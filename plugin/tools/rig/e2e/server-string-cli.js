'use strict';
const fs=require('node:fs'),path=require('node:path'),{launch}=require('./playwright');
const arg=(name,fallback)=>{const at=process.argv.indexOf('--'+name);return at<0?fallback:process.argv[at+1];};
async function main(){
 const base=arg('base'),output=path.resolve(arg('output')),engine=arg('engine','chromium'),layout=arg('layout','desktop');if(layout!=='desktop')throw Error('Server-string lane currently records actual desktop surfaces only');
 const selected=process.env.VELVETFIN_STRING_SELECTION?JSON.parse(fs.readFileSync(process.env.VELVETFIN_STRING_SELECTION,'utf8')).selectedCases:(arg('only-case',process.env.VELVETFIN_STRING_ONLY||'')).split(',').filter(Boolean);
 if(!Array.isArray(selected)||selected.some(value=>typeof value!=='string')||new Set(selected).size!==selected.length)throw Error('Invalid explicit server-string selection');
 const browser=await launch({base,engine,layout,pidFile:arg('pid-file')});try{
  const result=await require('./server-string-browser').run({browser,base,people:JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,output,only:selected});
  result.environment={engine,layout,runtimeVersion:process.env.VELVETFIN_RUNTIME_VERSION};result.scope='Actual scoped HTTP DTO mutations and real rendered native/Velvetfin consumers; no missing fields are manufactured.';fs.writeFileSync(path.join(output,'server-string-receipt.json'),JSON.stringify(result,null,2)+'\n');process.exitCode=result.passed||result.diagnosticOnly&&result.diagnosticPassed?0:1;
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
