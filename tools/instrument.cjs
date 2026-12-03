// Test-only AST instrumentation. Nothing from this file is embedded in the plugin.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createInstrumenter}=require('./test-deps/node_modules/istanbul-lib-instrument');
const {createCoverageMap}=require('./test-deps/node_modules/istanbul-lib-coverage');
const cache=new Map(),contexts=new Set();let receipt=null;
function start(){
 if(receipt)return;
 const output=path.resolve(process.env.VELVETFIN_AST_COVERAGE);fs.mkdirSync(output,{recursive:true});
 const id=crypto.randomUUID(),name=process.pid+'-'+id;
 fs.writeFileSync(path.join(output,name+'.started'),JSON.stringify({pid:process.pid,id}),{flag:'wx'});
 receipt={output,id,name,pid:process.pid};
}
function instrument(source,file){
 if(!process.env.VELVETFIN_AST_COVERAGE)return source;
 start();
 const key=file+'\0'+source;if(cache.has(key))return cache.get(key);
 const engine=createInstrumenter({compact:false,preserveComments:true,produceSourceMap:false});
 const result=engine.instrumentSync(source,path.resolve(file));cache.set(key,result);return result;
}
function collect(context){if(process.env.VELVETFIN_AST_COVERAGE&&context.__coverage__){start();contexts.add(context.__coverage__);}}
process.once('exit',()=>{
 if(!receipt)return;
 const map=createCoverageMap({});for(const coverage of contexts)map.merge(coverage);
 fs.writeFileSync(path.join(receipt.output,receipt.name+'.json'),JSON.stringify({pid:receipt.pid,id:receipt.id,coverage:map.toJSON()}),{flag:'wx'});
});
module.exports={instrument,collect};
