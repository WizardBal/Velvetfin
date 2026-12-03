/* Owned-loopback HTTP/WebSocket faults. No native client interface is replaced. */
'use strict';
const http=require('node:http'),net=require('node:net'),crypto=require('node:crypto'),zlib=require('node:zlib');
const VIEW_OWNER_HEADER='x-velvetfin-test-view-owner';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function safePath(value){const url=new URL(value,'http://127.0.0.1');for(const key of [...url.searchParams.keys()])if(/^(api_?key|access_token|token)$/i.test(key))url.searchParams.set(key,'REDACTED');return url.pathname+url.search;}
function responseEvidence(item,body,headers){
 item.responseBytes=body.length;item.responseSha256=sha(body);item.responseType=String(headers['content-type']||'');item.contentEncoding=String(headers['content-encoding']||'');
 try{const decoded=item.contentEncoding==='gzip'?zlib.gunzipSync(body):item.contentEncoding==='br'?zlib.brotliDecompressSync(body):item.contentEncoding==='deflate'?zlib.inflateSync(body):body;item.decodedResponseSha256=sha(decoded);const value=JSON.parse(decoded.toString('utf8'));item.responseItemIds=(Array.isArray(value)?value:value?.Items||[value]).filter(item=>item?.Id).map(item=>item.Id);}catch{}
}
async function create(base){
 const upstream=new URL(base);
 if(!['127.0.0.1','localhost','[::1]'].includes(upstream.hostname)||upstream.protocol!=='http:')throw Error('fault proxy upstream must be the owned loopback HTTP server');
 const hostname=upstream.hostname.replace(/^\[|\]$/g,''),events=[],rules=[],held=new Set(),connections=new Set(),upgrades=new Set(),wireObservers=[];let nextRule=0,nextEvent=0,nextUpgrade=0,closing;
 function select(request){return rules.find(rule=>rule.armed!==false&&(!rule.method||rule.method===request.method)&&rule.regex.test(request.url)&&(!rule.times||rule.hits<rule.times)&&
  (!rule.velvetfinViews||request.headers[VIEW_OWNER_HEADER]==='velvetfin'));}
 function event(request,rule){
  const row={id:++nextEvent,ruleId:rule.id,method:request.method,path:safePath(request.url),kind:rule.kind,at:Date.now(),websocket:request.headers.upgrade?.toLowerCase()==='websocket',requestDestination:request.headers['sec-fetch-dest']||null,requestBodyBytes:0};
  if(rule.velvetfinViews)row.requestOwner='velvetfin';
  const hash=crypto.createHash('sha256');request.on('data',chunk=>{row.requestBodyBytes+=chunk.length;hash.update(chunk);});request.once('end',()=>row.requestBodySha256=hash.digest('hex'));events.push(row);rule.hits++;return row;
 }
 function hold(item){return new Promise(resolve=>{const entry={resolve:()=>{item.releasedByClearAt=Date.now();held.delete(entry);resolve();},item};held.add(entry);});}
 const server=http.createServer((request,response)=>{
  const rule=select(request),item=rule?event(request,rule):null;
  const forwardAck=rule?.kind==='malformed'&&rule.forwardConfirmedPreferenceWrite===true&&request.method==='POST'&&new URL(request.url,upstream).pathname===upstream.pathname.replace(/\/$/,'')+'/DisplayPreferences/velvetfin';
  const forwardImage=rule?.kind==='malformed'&&rule.forwardMalformedImage===true&&request.method==='GET'&&new URL(request.url,upstream).pathname.startsWith(upstream.pathname.replace(/\/$/,'')+'/Items/')&&/\/Images\//.test(new URL(request.url,upstream).pathname);
  if(rule&&!forwardAck&&!forwardImage&&['status','malformed','empty'].includes(rule.kind)){
   const body=Buffer.from(rule.kind==='status'?JSON.stringify({error:'injected owned-loopback fault',ruleId:rule.id}):rule.kind==='empty'?'':'{"truncated":');
   const status=rule.kind==='status'?(rule.status||503):200,headers={'Content-Type':rule.contentType||'application/json','Cache-Control':'no-store','X-Velvetfin-Test-Fault':String(rule.id)};
   if(rule.bodyDigestProof&&rule.kind==='status')headers['X-Velvetfin-Test-Body-Sha256']=sha(body);
   item.responseHeaders=Object.fromEntries(Object.entries(headers).map(([name,value])=>[name.toLowerCase(),value]));
   item.bodyDigestHeader=headers['X-Velvetfin-Test-Body-Sha256']||null;
   response.once('finish',()=>{item.responseFinished=true;item.responseFinishedAt=Date.now();item.proxyWrittenBytes=body.length;item.proxyWrittenSha256=sha(body);item.bytesMeaning='Written by the proxy response stream; not evidence that the browser received or read the body.';});
   response.writeHead(status,headers);response.end(body);request.resume();item.status=status;item.injected=true;item.respondedAt=Date.now();responseEvidence(item,body,{'content-type':headers['Content-Type']});return;
  }
  if(rule?.kind==='network'){item.injected=true;item.destroyedAt=Date.now();request.socket.destroy();return;}
  const headers={...request.headers,host:upstream.host};
  delete headers[VIEW_OWNER_HEADER];
  const outgoing=http.request({hostname,port:upstream.port,path:request.url,method:request.method,headers},incoming=>{
   const chunks=[];incoming.on('data',chunk=>chunks.push(chunk));incoming.once('end',async()=>{
    const body=Buffer.concat(chunks);
    if(item){item.upstreamStatus=incoming.statusCode;item.status=incoming.statusCode;item.responseReceivedAt=Date.now();responseEvidence(item,body,incoming.headers);}
    if(forwardImage){
     const type=String(incoming.headers['content-type']||'');item.upstreamImage={status:incoming.statusCode,receivedAt:item.responseReceivedAt,bytes:body.length,sha256:sha(body),contentType:type,magicHex:body.subarray(0,16).toString('hex')};item.imageMutationApplied=false;
     if(incoming.statusCode===200&&/^image\/webp(?:;|$)/i.test(type)&&body.subarray(0,4).toString()==='RIFF'&&body.subarray(8,12).toString()==='WEBP'){
      let mutation;for(let position=12;position+8<=body.length;){const chunkType=body.subarray(position,position+4).toString(),length=body.readUInt32LE(position+4),start=position+8;if(start+length>body.length)break;if(chunkType==='VP8 '&&length>=10){mutation={chunkType,offset:start+3};break;}if(chunkType==='VP8L'&&length>=5){mutation={chunkType,offset:start};break;}position=start+length+(length%2);}
      if(mutation){const malformed=Buffer.from(body);mutation.originalByte=malformed[mutation.offset];malformed[mutation.offset]^=255;mutation.changedByte=malformed[mutation.offset];item.imageMutation=mutation;item.imageMutationApplied=true;const headers={'content-type':type,'cache-control':'no-store','content-length':String(malformed.length),'x-velvetfin-test-fault':String(rule.id),'x-velvetfin-test-body-sha256':sha(malformed),'x-velvetfin-test-upstream-status':'200'};item.injected=true;item.status=200;item.respondedAt=Date.now();item.responseHeaders=headers;item.bodyDigestHeader=headers['x-velvetfin-test-body-sha256'];responseEvidence(item,malformed,headers);response.once('finish',()=>{item.responseFinished=true;item.responseFinishedAt=Date.now();item.proxyWrittenBytes=malformed.length;item.proxyWrittenSha256=sha(malformed);});response.writeHead(200,headers);response.end(malformed);return;}
     }
    }
    if(forwardAck){
     item.upstreamResponse={status:incoming.statusCode,receivedAt:item.responseReceivedAt,bytes:body.length,sha256:sha(body),headersSha256:Object.fromEntries(Object.entries(incoming.headers).map(([key,value])=>[key,sha(Buffer.from(String(value)))]))};
     item.ackMutationApplied=incoming.statusCode===204;
     if(item.ackMutationApplied){
      const malformed=Buffer.from('{"truncated":'),headers={'content-type':'application/json','cache-control':'no-store','content-length':String(malformed.length),'x-velvetfin-test-fault':String(rule.id),'x-velvetfin-test-body-sha256':sha(malformed),'x-velvetfin-test-upstream-status':'204'};
      item.injected=true;item.status=200;item.respondedAt=Date.now();item.responseHeaders=headers;item.bodyDigestHeader=headers['x-velvetfin-test-body-sha256'];responseEvidence(item,malformed,headers);
      response.once('finish',()=>{item.responseFinished=true;item.responseFinishedAt=Date.now();item.proxyWrittenBytes=malformed.length;item.proxyWrittenSha256=sha(malformed);item.bytesMeaning='Written by the proxy after one actual upstream204 write; native UI consumption is not claimed.';});
      response.writeHead(200,headers);response.end(malformed);return;
     }
    }
    if(rule?.kind==='hold')await hold(item);
    if(rule?.kind==='delay')await new Promise(resolve=>setTimeout(resolve,rule.ms||3000));
    if(response.destroyed){if(item)item.delivery='client-closed-before-release';return;}
    response.writeHead(incoming.statusCode,incoming.headers);response.end(body);
    if(item){item.releasedAt=Date.now();item.delivery='response-delivered';}
   });incoming.once('error',error=>{if(item)item.error=String(error.message);response.destroy(error);});
  });
  outgoing.once('error',error=>{if(item)item.error=String(error.message);if(!response.headersSent)response.writeHead(502);response.end();});request.pipe(outgoing);
 });
 server.on('connection',socket=>{connections.add(socket);socket.once('close',()=>connections.delete(socket));});
 server.on('upgrade',async(request,socket,head)=>{
  const rule=select(request),item=rule?event(request,rule):null;
  if(rule&&['status','malformed','empty'].includes(rule.kind)){
   const status=rule.kind==='status'?(rule.status||503):200,body=Buffer.from(JSON.stringify({error:'injected owned-loopback WebSocket handshake',ruleId:rule.id})),header=Buffer.from(`HTTP/1.1 ${status} Injected Fault\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nX-Velvetfin-Test-Fault: ${rule.id}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n`),wire=Buffer.concat([header,body]);socket.end(wire);item.status=status;item.injected=true;item.faultResponseMarker=String(rule.id);item.responseHeaders={'content-type':'application/json','content-length':String(body.length),'x-velvetfin-test-fault':String(rule.id),'cache-control':'no-store',connection:'close'};item.wireHeaderSha256=sha(header);item.wireResponseSha256=sha(wire);item.respondedAt=Date.now();responseEvidence(item,body,{'content-type':'application/json'});return;
  }
  if(rule?.kind==='network'){item.injected=true;item.destroyedAt=Date.now();socket.destroy();return;}
  if(rule?.kind==='hold')await hold(item);
  if(rule?.kind==='delay')await new Promise(resolve=>setTimeout(resolve,rule.ms||3000));
  if(socket.destroyed){if(item)item.delivery='client-closed-before-upgrade';return;}
  const session={id:++nextUpgrade,client:socket,backend:null,path:safePath(request.url),createdAt:Date.now(),clientBytes:0,backendBytes:0,establishedAt:null};upgrades.add(session);
  const backend=net.connect(Number(upstream.port),hostname,()=>{
   let headers=`${request.method} ${request.url} HTTP/${request.httpVersion}\r\n`;for(const [name,value]of Object.entries({...request.headers,host:upstream.host}))headers+=name+': '+value+'\r\n';backend.write(headers+'\r\n');if(head.length)backend.write(head);socket.pipe(backend);backend.pipe(socket);if(item){item.releasedAt=Date.now();item.delivery='upgrade-forwarded';}
  });wireObservers.push(require('./websocket-wire').observe({request,client:socket,backend,browserBase:`http://127.0.0.1:${server.address().port}`+upstream.pathname,upstreamBase:upstream.href,id:session.id}));session.backend=backend;
  let handshake='';backend.on('data',chunk=>{session.backendBytes+=chunk.length;session.lastBackendDataAt=Date.now();if(session.status===undefined){handshake+=chunk.toString('latin1');const status=/^HTTP\/1\.[01] (\d{3}) /.exec(handshake);if(status){session.status=Number(status[1]);if(session.status===101)session.establishedAt=Date.now();if(item){item.status=session.status;item.establishedAt=session.establishedAt;}}}});
  socket.on('data',chunk=>session.clientBytes+=chunk.length);backend.once('error',error=>{if(item)item.error=String(error.message);socket.destroy();});socket.once('error',()=>backend.destroy());
  socket.once('close',()=>{session.closedAt=Date.now();backend.destroy();upgrades.delete(session);});backend.once('close',()=>{if(!socket.destroyed)socket.destroy();});
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return{base:`http://127.0.0.1:${server.address().port}`+upstream.pathname,events,
  set(rule){const record={...rule,id:++nextRule,hits:0,method:rule.method?.toUpperCase(),regex:new RegExp(rule.pattern)};rules.push(record);return record;},
  clear(){rules.length=0;for(const entry of [...held])entry.resolve();},
  wireSnapshot(){return wireObservers.map(observer=>observer.snapshot());},
  dropWebSockets(){const at=Date.now(),dropped=[];for(const session of [...upgrades])if(session.establishedAt&&!session.client.destroyed&&!session.backend.destroyed){const row={id:++nextEvent,kind:'drop-established-websocket',at,sessionId:session.id,path:session.path,websocket:true,establishedAt:session.establishedAt,clientBytes:session.clientBytes,backendBytes:session.backendBytes,lastBackendDataAt:session.lastBackendDataAt};events.push(row);dropped.push(row);session.client.destroy();session.backend.destroy();}return{at,count:dropped.length,connections:dropped,events:dropped};},
  async close(){if(closing)return closing;this.clear();for(const session of upgrades){session.client.destroy();session.backend.destroy();}for(const socket of connections)socket.destroy();closing=new Promise(resolve=>server.close(()=>{for(const observer of wireObservers)observer.detach();resolve();}));return closing;}
 };
}
module.exports={create,VIEW_OWNER_HEADER};
