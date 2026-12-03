const fs=require('node:fs'),path=require('node:path');
const {createCoverageMap}=require('./test-deps/node_modules/istanbul-lib-coverage');
const {readReceipts}=require('./coverage_accounting.cjs');
const libReport=require('./test-deps/node_modules/istanbul-lib-report'),reports=require('./test-deps/node_modules/istanbul-reports');
const root=path.resolve(__dirname,'..'),dir=path.resolve(process.argv[2]),map=createCoverageMap({});
for(const coverage of readReceipts(dir))map.merge(coverage);
const output=process.argv[3]?path.resolve(process.argv[3]):path.join(root,'.test-results');
const out=path.join(output,'coverage-full');fs.mkdirSync(out,{recursive:true});
const context=libReport.createContext({dir:out,coverageMap:map});reports.create('html').execute(context);reports.create('text-summary').execute(context);
const summary={scope:'AST statements, functions and branches from all UI tests. No production exclusions or ignore directives.',total:map.getCoverageSummary().toJSON(),files:{}};
const missing=[];
for(const file of map.files()){
 const coverage=map.fileCoverageFor(file),data=coverage.toJSON();summary.files[path.relative(root,file).replace(/\\/g,'/')]=coverage.toSummary().toJSON();
 const source=fs.readFileSync(file,'utf8').split('\n');
 missing.push({file:path.relative(root,file),statements:Object.keys(data.s).filter(id=>!data.s[id]).map(id=>({id,line:data.statementMap[id].start.line,text:source[data.statementMap[id].start.line-1]?.trim()})),functions:Object.keys(data.f).filter(id=>!data.f[id]).map(id=>({id,...data.fnMap[id]})),branches:Object.entries(data.b).flatMap(([id,hits])=>hits.flatMap((hit,index)=>{const line=data.branchMap[id].locations[index].start.line||data.branchMap[id].loc.start.line;return hit?[]:[{id,index,line,type:data.branchMap[id].type,text:source[line-1]?.trim()}];}))});
}
fs.writeFileSync(path.join(output,'coverage-full.json'),JSON.stringify(map.toJSON()));
fs.writeFileSync(path.join(output,'coverage-full-summary.json'),JSON.stringify(summary,null,2));
fs.writeFileSync(path.join(output,'coverage-missing.json'),JSON.stringify(missing,null,2));
