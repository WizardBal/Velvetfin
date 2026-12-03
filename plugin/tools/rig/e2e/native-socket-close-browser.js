(function instrument(){
 'use strict';
 const descriptor=Object.getOwnPropertyDescriptor(WebSocket.prototype,'close'),original=descriptor.value,urlGetter=Object.getOwnPropertyDescriptor(WebSocket.prototype,'url').get,stateGetter=Object.getOwnPropertyDescriptor(WebSocket.prototype,'readyState').get;
 let sequence=0;const documentId=crypto.randomUUID();
 function close(){
  let target,before,stack,at;try{target=Reflect.apply(urlGetter,this,[]);before=Reflect.apply(stateGetter,this,[]);stack=String(new Error().stack||'');at=Date.now();}catch{}
  try{return Reflect.apply(original,this,arguments);}finally{try{if(target!==undefined){const after=Reflect.apply(stateGetter,this,[]);globalThis.__vfNativeCloseCapture(JSON.stringify({documentId,sequence:++sequence,at,timeOrigin:performance.timeOrigin,target,before,after,stack}));}}catch{}}
 }
 Object.defineProperty(WebSocket.prototype,'close',{...descriptor,value:close});
})();
//# sourceURL=velvetfin-test-instrumentation://native-socket-close/init.js
