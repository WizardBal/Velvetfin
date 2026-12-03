'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {shortestSubsequence}=require('./faults');

test('finds a shorter nonmonotonic causal subsequence than ddmin',async()=>{
 const steps=['a','b','c','d'];
 const result=await shortestSubsequence(steps,async candidate=>({outcome: candidate.join('')==='abcd'||candidate.join('')==='ab'||candidate.join('')==='c'?'reproduced':'not-reproduced',reference:{candidate}}));
 assert.equal(result.complete,true);assert.deepEqual(result.steps,['c']);assert.deepEqual(result.indices,[2]);
});
test('infrastructure uncertainty or budget exhaustion cannot certify a shortest result',async()=>{
 const uncertain=await shortestSubsequence(['a'],async()=>({outcome:'uncertain'}));
 assert.equal(uncertain.complete,false);
 const limited=await shortestSubsequence(['a','b'],async()=>({outcome:'not-reproduced'}),{budget:1});
 assert.equal(limited.complete,false);
});
