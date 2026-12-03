/* Passive owned-proxy observations, not browser/CDP events or decoded messages.
   RFC6455 sections4.2 and5.2: https://www.rfc-editor.org/rfc/rfc6455 */
'use strict';
const crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const MAX_HEADER=65536,MAX_FRAME=1024*1024,MAX_CAPTURE=8*1024*1024;
function address(value){const url=new URL(value),keys=[...url.searchParams.keys()].filter(key=>/^(api_?key|access_token|token)$/i.test(key));const token=keys.length===1?url.searchParams.get(keys[0]):null,original=url.href;for(const key of keys)url.searchParams.set(key,'REDACTED');return{url:url.href,urlSha256:sha(Buffer.from(original)),tokenSha256:token?sha(Buffer.from(token)):null};}
function loopback(value){const url=new URL(value);if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password)throw Error('wire observer requires an owned loopback HTTP origin');return url;}
function decoder(row){
 let header=Buffer.alloc(0),pending=Buffer.alloc(0),captured=0,disabled=false;
 const fail=message=>{row.captureErrors.push(message);disabled=true;header=Buffer.alloc(0);pending=Buffer.alloc(0);};
 function frames(bytes,at){
  pending=Buffer.concat([pending,bytes]);
  while(pending.length>=2&&!disabled){
   const first=pending[0],second=pending[1],opcode=first&15,fin=!!(first&128),masked=!!(second&128),length=second&127;let size=length,offset=2;
   if(masked)return fail('Server wire frame is unexpectedly masked');
   if(![0,1,2,8,9,10].includes(opcode))return fail('Reserved server frame opcode');
   if(length===126){if(pending.length<4)return;size=pending.readUInt16BE(2);offset=4;if(size<126)return fail('Nonminimal16-bit frame length');}
   if(length===127){if(pending.length<10)return;const big=pending.readBigUInt64BE(2);if(big<65536n||big>BigInt(MAX_FRAME))return fail('Nonminimal or oversized64-bit frame length');size=Number(big);offset=10;}
   if(size>MAX_FRAME)return fail('Wire frame exceeds capture bound');
   if(opcode>=8&&(!fin||size>125))return fail('Invalid control frame geometry');
   if(pending.length<offset+size)return;
   const wire=pending.subarray(0,offset+size),payload=wire.subarray(offset);captured+=wire.length;
   if(captured>MAX_CAPTURE)return fail('Wire frame ledger exceeds capture bound');
   row.frames.push({at,fin,opcode,rsv:(first>>4)&7,payloadBytes:payload.length,payloadSha256:sha(payload),wireBytes:wire.length,wireSha256:sha(wire),wireBase64:wire.toString('base64'),representation:'Exact unmasked server wire frame; negotiated extension bytes are not decoded application data.'});
   pending=pending.subarray(offset+size);
  }
 }
 return{feed(chunk,at=Date.now()){
  if(disabled)return;
  try{
   if(!row.response){
    header=Buffer.concat([header,chunk]);const end=header.indexOf('\r\n\r\n');
    if(end<0){if(header.length>MAX_HEADER)fail('Native upstream HTTP upgrade headers exceed capture bound');return;}
    if(end+4>MAX_HEADER)return fail('Native upstream HTTP upgrade headers exceed capture bound');
    const raw=header.subarray(0,end+4),lines=raw.toString('latin1').split('\r\n'),status=/^HTTP\/1\.[01] ([1-5][0-9]{2})(?: |$)/.exec(lines.shift());
    if(!status)return fail('Upstream wire response has no valid HTTP status line');
    const headers=[];for(const line of lines.filter(Boolean)){const colon=line.indexOf(':');if(colon<=0)return fail('Malformed upstream wire response header');headers.push([line.slice(0,colon),line.slice(colon+1).trim()]);}
    row.response={status:Number(status[1]),at,rawHeaderBase64:raw.toString('base64'),rawHeaderBytes:raw.length,rawHeaderSha256:sha(raw),headers,statusSource:'Actual upstream TCP response bytes observed by the owned transparent proxy'};
    const rest=header.subarray(end+4);header=Buffer.alloc(0);if(row.response.status===101)frames(rest,at);
   }else if(row.response.status===101)frames(chunk,at);
  }catch(error){fail('Wire decoder failed: '+String(error.message));}
 },partial(){return{headerBytes:header.length,frameBytes:pending.length,disabled};}};
}
function observe({request,client,backend,browserBase,upstreamBase,id}){
 const browser=loopback(browserBase),upstream=loopback(upstreamBase);
 const actual=new URL(request.url,browser),target=new URL(request.url,upstream);
 if(actual.origin!==browser.origin||target.origin!==upstream.origin)throw Error('Wire request escapes owned proxy origins');
 actual.protocol=target.protocol='ws:';
 const rawHeaders=request.rawHeaders||[],keyIndex=rawHeaders.findIndex((value,index)=>index%2===0&&value.toLowerCase()==='sec-websocket-key');
 const row={schema:'owned-websocket-wire/v1',id:String(id),proxyPid:process.pid,createdAt:Date.now(),browserBase:browser.href,upstreamBase:upstream.href,...address(actual.href),upstream:address(target.href),request:{method:request.method,httpVersion:request.httpVersion,secWebSocketKey:keyIndex<0?null:rawHeaders[keyIndex+1],headersSha256:rawHeaders.reduce((pairs,value,index,all)=>index%2?pairs:[...pairs,[value,sha(Buffer.from(all[index+1]))]],[])},frames:[],captureErrors:[],transportErrors:[],backendBytes:0,clientBytes:0};
 const parser=decoder(row),hash=crypto.createHash('sha256');
 const onConnect=()=>row.upstreamEndpoint={remoteAddress:backend.remoteAddress,remotePort:backend.remotePort,localAddress:backend.localAddress,localPort:backend.localPort,observedAt:Date.now()};
 const onData=chunk=>{row.backendBytes+=chunk.length;hash.update(chunk);row.lastBackendDataAt=Date.now();parser.feed(chunk,row.lastBackendDataAt);};
 const onClientData=chunk=>{row.clientBytes+=chunk.length;};
 const onError=error=>row.transportErrors.push({at:Date.now(),message:String(error.message)});
 const onBackendClose=()=>row.backendClosedAt=Date.now(),onClientClose=()=>row.clientClosedAt=Date.now();
 backend.on('connect',onConnect);backend.on('data',onData);backend.on('error',onError);backend.on('close',onBackendClose);client.on('data',onClientData);client.on('close',onClientClose);
 return{row,snapshot(){return structuredClone({...row,backendSha256:hash.copy().digest('hex'),partial:parser.partial()});},detach(){backend.off('connect',onConnect);backend.off('data',onData);backend.off('error',onError);backend.off('close',onBackendClose);client.off('data',onClientData);client.off('close',onClientClose);}};
}
module.exports={observe,decoder,address,MAX_HEADER,MAX_FRAME,MAX_CAPTURE};
