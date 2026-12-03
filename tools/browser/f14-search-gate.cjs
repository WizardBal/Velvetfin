'use strict';
// Gate adapter for actual selected Search bytes; supplied controller/token fixture is not a live server journey.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const inventory=require('./f14-search-inputs.cjs');
const names=Object.freeze(['boot.js','velvetfin.js','theme-core.css']);
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const relative=(root,file)=>path.relative(root,file).replaceAll('\\','/');
function inputFiles(root,subject){return [...new Set([...inventory.inputFiles(root),...names.map(name=>relative(root,subject.files[name]))])].sort();}
function snapshot(root,subject){const confined=require('../test_assets.cjs').confinedPath;
    return Object.fromEntries(inputFiles(root,subject).map(name=>[name,sha(fs.readFileSync(confined(root,name)))]));}
function context(root,subject){return {root,subject,inputHashes:snapshot(root,subject)};}
function validate(report,ctx){
    const result=inventory.results(report,ctx),errors=[...result.errors];
    if(!/^search-run-[a-f0-9-]+$/.test(report?.run||'')||!Array.isArray(report?.errors))errors.push('Search receipt run/errors are invalid');
    for(const name of names)if(report?.selectedAssets?.[name]?.path!==relative(ctx.root,ctx.subject.files[name]))errors.push('Search selected asset path mismatch: '+name);
    const browsers=Array.isArray(report?.browsers)?report.browsers:[];
    for(const browser of browsers){try{
        const file=require('../test_assets.cjs').confinedPath(ctx.root,browser.executable);
        if(sha(fs.readFileSync(file))!==browser.sha256)errors.push('Search browser executable changed: '+browser.engine);
    }catch(error){errors.push('Search browser executable invalid: '+error.message);}}
    return {...result,passed:errors.length===0,errors,tests:result.tests.map(test=>({...test,name:'F-14 '+test.name}))};
}
function run(){
    const root=path.resolve(__dirname,'../..'),assets=require('../test_assets.cjs'),ctx=context(root,assets.subject());
    const base=assets.resultPath('f14-search-gate');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'gate-run-'));
    const environment={...process.env};delete environment.VF_SEARCH_ENGINE;
    const log=path.join(directory,'search.log'),fd=fs.openSync(log,'wx'),hashes={...ctx.inputHashes};let child;
    try{child=spawnSync(process.execPath,['--test','tools/browser/f14-search-production.cjs'],{cwd:root,env:environment,stdio:['ignore',fd,fd],timeout:2700000});}
    finally{fs.closeSync(fd);}
    const logBytes=fs.readFileSync(log);hashes[relative(root,log)]=sha(logBytes);
    const runnerFailure='Search browser runner failed: '+(child.error?.message||child.signal||'exit '+child.status)+'; log '+relative(root,log);
    try{
        if(child.error||child.signal||!Number.isInteger(child.status))throw Error(runnerFailure);
        const matches=[...logBytes.toString('utf8').matchAll(/(?:^|\n)(?:# )?F14 Search production receipt: ([^\r\n]+)/g)];
        if(matches.length!==1)throw Error(child.status===0?'Search runner did not publish exactly one receipt':runnerFailure);
        const file=path.resolve(matches[0][1].trim()),parent=path.dirname(file),expectedRoot=assets.resultPath('f14-search-production');
        if(path.basename(file)!=='receipt.json'||path.dirname(parent)!==expectedRoot||!/^search-run-[a-f0-9-]+$/.test(path.basename(parent)))throw Error('Search receipt escaped its selected output');
        const confined=require('../test_assets.cjs').confinedPath(root,relative(root,file));
        const bytes=fs.readFileSync(confined),report=JSON.parse(bytes);hashes[relative(root,file)]=sha(bytes);
        const result=validate(report,ctx);
        for(const browser of report.browsers||[])hashes[browser.executable]=browser.sha256;
        if(child.status!==0)result.errors.unshift(runnerFailure);
        if(JSON.stringify(snapshot(root,ctx.subject))!==JSON.stringify(ctx.inputHashes))result.errors.push('Search inputs changed during execution');
        const passed=result.errors.length===0;
        return {...result,passed,tests:passed?result.tests:[],hashes,subjectId:ctx.subject.id,reference:{receipt:relative(root,file),log:relative(root,log)},limitations:report.limitations};
    }catch(error){return {passed:false,tests:[],errors:[error.message],hashes,subjectId:ctx.subject.id};}
}
module.exports={names,inputFiles,snapshot,context,validate,run};
