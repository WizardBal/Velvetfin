'use strict';
const fs=require('node:fs'),path=require('node:path'),{launch}=require('./playwright');
const arg=(name,fallback)=>{const index=process.argv.indexOf('--'+name);return index<0?fallback:process.argv[index+1]};
async function main(){
 const base=arg('base'),output=path.resolve(arg('output')),engine=arg('engine','chromium'),layout=arg('layout','desktop');if(layout!=='desktop')throw Error('Conflict/clock currently records desktop contexts; other layouts are not inferred');
 const browser=await launch({base,engine,layout,pidFile:arg('pid-file')});try{const result=await require('./conflict-clock').run({browser,base,people:JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,output,only:(arg('only-id',process.env.VELVETFIN_CONFLICT_CLOCK_ONLY||'')).split(',').filter(Boolean)});result.environment={engine,layout,runtimeVersion:process.env.VELVETFIN_RUNTIME_VERSION};result.scope='Real native controls and saved server records; browser Date-only clocks leave real timers/performance and server task clocks unchanged.';fs.writeFileSync(path.join(output,'conflict-clock-receipt.json'),JSON.stringify(result,null,2)+'\n');process.exitCode=result.passed?0:1;}finally{await browser.close();}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});
