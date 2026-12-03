'use strict';
// Historical startup control, located by syntax rather than timer formatting.
const {assetScope,installedRuntimeLifecycle,runtimeFunctionBody,runtimeOwnershipExpression,runtimeOwnershipStatement}=require('../source-fixture.cjs');
function originalCondition(node){
 let original=runtimeOwnershipExpression(node);
 while(original!==node){
  node=original;
  original=runtimeOwnershipExpression(node);
 }
 return original;
}
function startupBaseline(source){
 const info=assetScope(source),{outer,block,guard}=info;
 const runtime=block.body, bundle=(guard?.alternate||outer).body;
 const functions=[...new Set([...runtime,...bundle])].filter(n=>n.type==='FunctionDeclaration'&&n.id?.name==='reconcileSession');
 if(functions.length!==1)throw Error('Expected exactly one session reconciler');
 const reconcile=functions[0], inline=runtime.includes(reconcile);
 if(!inline){
  const factories=bundle.filter(n=>n.type==='FunctionDeclaration'&&n.id?.name==='createSessionMonitor');
  const lifecycle=installedRuntimeLifecycle(info),installBody=lifecycle?.block.body??runtime;
  const installs=installBody.flatMap(n=>n.type==='VariableDeclaration'?n.declarations:[])
   .map(n=>runtimeOwnershipExpression(n.init)).filter(n=>n?.type==='CallExpression'&&n.callee?.name==='createSessionMonitor');
  const maintenance=factories.flatMap(n=>runtimeFunctionBody(n).body).filter(n=>n.type==='FunctionDeclaration'&&n.id?.name==='runMaintenance');
  const calls=maintenance.flatMap(n=>runtimeFunctionBody(n).body).filter(n=>n.type==='TryStatement').map(n=>{
   const first=runtimeFunctionBody({body:n.block}).body.find(statement=>!/^stryCov_/.test(statement.expression?.callee?.name||''));
   return runtimeOwnershipStatement(first)?.expression;
  }).filter(n=>n?.type==='CallExpression'&&n.callee?.name===reconcile.id.name);
  if(lifecycle&&runtime.some(node=>node.declarations?.some(decl=>runtimeOwnershipExpression(decl.init)?.callee?.name==='createSessionMonitor')))throw Error('Unexpected second session installer');
  if(factories.length!==1||installs.length!==1||maintenance.length!==1||calls.length!==1)throw Error('Expected one installed session reconciler');
 }
 const reconcileBody=runtimeFunctionBody(reconcile).body;
 const branches=reconcileBody.filter(n=>{
  if(n.type!=='IfStatement')return false;
  const condition=originalCondition(n.test);
  return condition?.type==='Identifier'&&condition.name==='uid';
 });
 if(branches.length!==1||branches[0].alternate)throw Error('Expected one final signed-in startup branch');
 const branch=branches[0],text=source.slice(branch.start,branch.end);
 // Require the current guarded Home repair before deliberately removing it.
 const witnesses=inline
  ? ['Prefs.load()', 'Data.owns(actor)', 'readyRevision !== readyHomeRevision', 'Home.show(page)']
  : ['prefs.load()', 'deps.lifetime.isActive(actor)', 'readyRevision !== deps.readyRevision()', 'home.show(page)'];
 const normalized=text.replace(/\s+/g,'');
 for(const witness of witnesses){
  if(!normalized.includes(witness.replace(/\s+/g,'')))throw Error('Startup branch lost required ownership/repair witness: '+witness);
 }
 if(reconcileBody.at(-1)!==branch)throw Error('Signed-in startup branch is no longer the final reconciler statement');
 const oldBranch=inline?'if (uid) Prefs.load();':'if (uid) void prefs.load();';
 return source.slice(0,branch.start)+oldBranch+source.slice(branch.end);
}
module.exports={startupBaseline};
if(require.main===module){let source='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{source+=chunk;});process.stdin.on('end',()=>{process.stdout.write(startupBaseline(source));});}
