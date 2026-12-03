'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch}=require('./playwright');
const {run}=require('./navigation');
const arg=(name,fallback)=>{const index=process.argv.indexOf('--'+name);return index<0?fallback:process.argv[index+1]};
async function main(){
 const base=arg('base');if(!base)throw Error('--base required');const people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,output=path.resolve(arg('output','.test-results/navigation')),engine=arg('engine','chromium'),layout=arg('layout','desktop');
 const browser=await launch({engine,layout,base,pidFile:arg('pid-file')});
 try{const report=await run(browser,{base,people,output,only:(arg('only-id',process.env.VELVETFIN_NAVIGATION_ONLY||'')).split(',').filter(Boolean)});report.environment={engine,layout,server:process.env.VELVETFIN_RUNTIME_VERSION};report.blockedExternal=browser.blocked;fs.writeFileSync(path.join(output,'navigation-receipt.json'),JSON.stringify(report,null,2)+'\n');process.exitCode=report.passed?0:1;}finally{await browser.close()}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});
