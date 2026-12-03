const {test}=require('node:test'),assert=require('node:assert/strict');
const {selectTests}=require('./selection.cjs');
const entry=(file,tests,statics=[])=>({file,coverage:{source_fingerprint:'current',tests,static:statics}});
test('static coverage retains all tests in that file and every other covering file',()=>{
 const result=selectTests([entry('first',{one:[],two:[]},['7']),entry('second',{three:['7'],four:[]})],'7','current');
 assert.deepEqual(result,{files:['first','second'],names:['one','two','three']});
});
test('dynamic selection excludes unrelated tests without dropping later files',()=>{
 const result=selectTests([entry('first',{one:['7'],two:['8']}),entry('second',{three:['7']})],'7','current');
 assert.deepEqual(result,{files:['first','second'],names:['one','three']});
});
test('uncovered mutants stay uncovered and stale coverage is refused',()=>{
 assert.deepEqual(selectTests([entry('first',{one:['8']})],'7','current'),{files:[],names:[]});
 assert.throws(()=>selectTests([entry('first',{one:['7']})],'7','changed'),/another instrumented source/);
});
