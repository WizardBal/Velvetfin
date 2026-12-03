'use strict';
const parser=require('../test-deps/node_modules/@babel/parser');
const sourceFixture=require('../source-fixture.cjs');
function inspect(source){
 const ast=parser.parse(source), calls=ast.program.body.filter(n=>n.type==='ExpressionStatement'&&n.expression.type==='CallExpression'&&n.expression.callee.type==='FunctionExpression'&&n.expression.arguments.length===0);
 if(calls.length!==1)throw Error('Expected one production IIFE');
 const call=calls[0], body=call.expression.callee.body.body;
 const instrumented=/function stryNS_[A-Za-z0-9_]+\s*\(/.test(source);
 let guard=null;
 if(instrumented){
  guard=body[0];
  const noOp=guard?.consequent?.type==='BlockStatement'&&(guard.consequent.body.length===0||(guard.consequent.body.length===1&&guard.consequent.body[0].type==='BlockStatement'&&guard.consequent.body[0].body.length===0));
  if(body.length!==1||guard?.type!=='IfStatement'||guard.test.type!=='CallExpression'||!/^stryMutAct_/.test(guard.test.callee.name||'')||!noOp||guard.alternate?.type!=='BlockStatement'||guard.alternate.body[0]?.type!=='ExpressionStatement'||!/^stryCov_/.test(guard.alternate.body[0].expression?.callee?.name||''))throw Error('Unknown Stryker IIFE wrapper');
 }else if(source.includes('stryMutAct_')||source.includes('stryCov_'))throw Error('Unknown Stryker instrumentation');
 return {ast,call,guard,header:instrumented?source.slice(0,call.start):''};
}
function objectInitializer(node){
 if(node?.type==='ObjectExpression')return;
 if(node?.type!=='ConditionalExpression'||node.test?.type!=='CallExpression'||!/^stryMutAct_/.test(node.test.callee?.name||'')||node.consequent?.type!=='ObjectExpression'||node.consequent.properties.length||node.alternate?.type!=='SequenceExpression'||node.alternate.expressions.length!==2||!/^stryCov_/.test(node.alternate.expressions[0]?.callee?.name||'')||node.alternate.expressions[1]?.type!=='ObjectExpression')throw Error('Unknown instrumented object initializer');
}
function activation(){return 'globalThis.__stryker__={activeMutant:'+JSON.stringify(process.env.__STRYKER_ACTIVE_MUTANT__??null)+'};\n';}
function fragment(source,info){
 if(!info.guard)return {before:'',after:''};
 return {before:activation()+info.header+source.slice(info.guard.start,info.guard.alternate.body[0].end)+'\n',after:'\n}'};
}
function hero(source,marker){
 const declarations=[];sourceFixture.visit(parser.parse(source),node=>{if(node.type==='FunctionDeclaration'&&['velvetfinThemeGate','startRuntime'].includes(node.id?.name))declarations.push(node);});
 if(declarations.length){const boundary=sourceFixture.wiringBoundary(source);if(marker!==undefined&&marker!==boundary.at&&!(marker>=boundary.at&&marker<=boundary.node.start))throw Error('Wiring boundary is not the runtime initializer boundary');return (boundary.guard?activation():'')+sourceFixture.injectRuntimeExports(source,'window.geometryReview={Hero,Prefs,Customize,el};',{truncate:true});}
 const info=inspect(source), block=info.guard?info.guard.alternate:info.call.expression.callee.body;
 if(marker<block.start||marker>block.end||block.body.some(n=>n.start<marker&&n.end>marker))throw Error('Wiring boundary is not between top-level IIFE statements');
 return (info.guard?activation():'')+source.slice(0,marker)+'window.geometryReview={Hero,Prefs,Customize,el};'+(info.guard?'}':'')+'})();';
}
async function collect(context){
 if(typeof globalThis.__vfRecordBrowserCoverage!=='function')return;
 for(const page of context.pages()){
  const coverage=await page.evaluate(()=>globalThis.__stryker__?.mutantCoverage||null);
  if(coverage)globalThis.__vfRecordBrowserCoverage(coverage);
 }
}
function popup(source,marker){
 const declarations=[];sourceFixture.visit(parser.parse(source),node=>{if(node.type==='FunctionDeclaration'&&['velvetfinThemeGate','startRuntime'].includes(node.id?.name))declarations.push(node);});
 if(declarations.length){const boundary=sourceFixture.wiringBoundary(source);if(marker!==undefined&&marker!==boundary.at&&!(marker>=boundary.at&&marker<=boundary.node.start))throw Error('Wiring boundary is not the runtime initializer boundary');return (boundary.guard?activation():'')+sourceFixture.injectRuntimeExports(source,'window.popupTest={Pop,LibraryHover,Prefs,CFG,Data};',{truncate:true});}
 const info=inspect(source), block=info.guard?info.guard.alternate:info.call.expression.callee.body;
 if(marker<block.start||marker>block.end||block.body.some(n=>n.start<marker&&n.end>marker))throw Error('Wiring boundary is not between top-level IIFE statements');
 return (info.guard?activation():'')+source.slice(0,marker)+'window.popupTest={Pop,LibraryHover,Prefs,CFG,Data};'+(info.guard?'}':'')+'})();';
}
module.exports={inspect,objectInitializer,fragment,hero,popup,collect};
