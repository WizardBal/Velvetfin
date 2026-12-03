/* Exact same-run qualification only. Raw diagnostics are never modified. */
'use strict';
const {assemble}=require('./native-hls-assemble');
function qualification(observation,runtimeVersion){
 if(!['J-18','J-27'].includes(observation?.journey)||observation?.environment?.engine!=='chromium'||runtimeVersion!=='12.2')return null;
 const assembled=assemble(observation,runtimeVersion),index=assembled.sourceReferences?.consoleIndex,console=observation.rawDiagnostics?.console;
 if(!assembled.eligible||!Number.isInteger(index)||!Array.isArray(console)||!console[index]||observation.setup?.passed!==true)return null;
 const identity=observation.setup.identity||{};if(identity.userId!==assembled.proof?.actor?.userId)return null;
 if(!Array.isArray(observation.dom)||!observation.dom.some(scope=>Array.isArray(scope.players)&&scope.players.length>0&&scope.players.every(player=>player.foreign===0)&&Array.isArray(scope.visibleOverlays)&&scope.visibleOverlays.length===0))return null;
 return{consoleIndex:index,proof:assembled.proof,sourceReferences:assembled.sourceReferences,startupStall:assembled.startupStall};
}
module.exports={qualification};
