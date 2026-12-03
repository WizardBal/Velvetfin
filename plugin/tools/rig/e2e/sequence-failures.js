/* Keep distinct observed failures distinct while minimizing generated sequences. */
'use strict';
function targets(result) {
 if(result.setupFailure||!result.failure)return[];
 const found=[];
 for(const check of result.lifecycle?.checks||[])if(check.passed===false&&typeof check.id==='string'&&!found.some(target=>target.id===check.id))found.push({kind:'lifecycle',id:check.id});
 for(const check of result.otherFailures||[])if(typeof check.message==='string'&&!found.some(target=>target.message===check.message))found.push({kind:'invariant',message:check.message});
 if(!found.length&&result.failure.kind!=='lifecycle-assertion'&&typeof result.failure.message==='string')found.push({kind:'action',message:result.failure.message});
 return found;
}
function matches(result,target) {
 if(result.setupFailure||!result.failure)return false;
 if(target.kind==='lifecycle')return(result.lifecycle?.checks||[]).some(check=>check.id===target.id&&check.passed===false);
 if(target.kind==='invariant')return(result.otherFailures||[]).some(check=>check.message===target.message);
 return target.kind==='action'&&result.failure.kind==='action-or-invariant'&&result.failure.message===target.message;
}
module.exports={targets,matches};
