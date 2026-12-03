const {within}=require('../../tools/test_support.cjs');
/* Unit tests of the fixture transport over actual owned loopback sockets.
 * This is not a real-Jellyfin behavior or release integration claim. */
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto');
const {create,VIEW_OWNER_HEADER}=require('../../plugin/tools/rig/e2e/fault-proxy');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){const end=Date.now()+2000;while(!fn()){if(Date.now()>end)throw Error('fixture transport observation timed out');await sleep(5);}}
async function fixture(t){
 const sockets=new Set(),hits=[],viewOwners=[];let pending;
 const server=http.createServer((request,response)=>{hits.push(request.url);viewOwners.push(request.headers[VIEW_OWNER_HEADER]);if(request.url==='/pending'){pending=response;return;}response.setHeader('Content-Type','application/json');response.end('{"Items":[{"Id":"owned-item"}]}');});
 server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 server.on('upgrade',(request,socket)=>{const accept=crypto.createHash('sha1').update(request.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');socket.write(Buffer.concat([Buffer.from([0x81,5]),Buffer.from('hello')]));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const proxy=await create('http://127.0.0.1:'+server.address().port+'/');
 t.after(async()=>{await proxy.close();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));});
 return{proxy,hits,viewOwners,pending:()=>pending};
}
test('fixture faults only marked Views and strips the ownership marker before forwarding',async t=>{
 const {proxy,viewOwners}=await fixture(t);
 const rule=proxy.set({pattern:'^/UserViews$',method:'GET',kind:'status',status:401,velvetfinViews:true});
 const request=async headers=>{
  const response=await fetch(proxy.base+'UserViews',{headers});
  await response.arrayBuffer();
  return response.status;
 };
 assert.equal(await request(),200);
 assert.equal(await request({[VIEW_OWNER_HEADER]:'jellyfin'}),200);
 assert.equal(await request({[VIEW_OWNER_HEADER]:'velvetfin'}),401);
 assert.equal(rule.hits,1);
 assert.equal(proxy.events[0].requestOwner,'velvetfin');
 proxy.clear();
 assert.equal(await request({[VIEW_OWNER_HEADER]:'velvetfin'}),200);
 assert.deepEqual(viewOwners,[undefined,undefined,undefined]);
});
test('fixture status/malformed records match actual response bodies and finite consumer hits',async t=>{
 const {proxy,hits}=await fixture(t),rule=proxy.set({pattern:'^/fault$',method:'GET',kind:'status',status:503,times:1,bodyDigestProof:true});const response=await fetch(proxy.base+'fault'),body=await response.text();assert.equal(response.status,503);assert.equal(response.headers.get('x-velvetfin-test-fault'),String(rule.id));assert.equal(rule.hits,1);assert.equal(hits.length,0);assert.equal(proxy.events[0].responseSha256,crypto.createHash('sha256').update(body).digest('hex'));
 await until(()=>proxy.events[0].responseFinished);const written=proxy.events[0];assert.equal(response.headers.get('x-velvetfin-test-body-sha256'),written.responseSha256);assert.equal(written.proxyWrittenBytes,Buffer.byteLength(body));assert.equal(written.proxyWrittenSha256,written.responseSha256);assert(written.responseFinishedAt>=written.at);assert.match(written.bytesMeaning,/not evidence that the browser received or read/);
 assert.equal((await fetch(proxy.base+'fault')).status,200);assert.equal(hits.length,1);proxy.set({pattern:'^/malformed$',kind:'malformed'});const bad=await fetch(proxy.base+'malformed');assert.equal(await bad.text(),'{"truncated":');assert.equal(proxy.events.at(-1).status,200);
});
test('fixture holds an actual upstream response until clear and records its delivery',async t=>{
 const {proxy}=await fixture(t);proxy.set({pattern:'^/held$',kind:'hold'});let settled=false;const reply=fetch(proxy.base+'held').then(response=>response.json()).then(value=>{settled=true;return value;});await until(()=>proxy.events[0]?.responseReceivedAt);assert.equal(settled,false);assert.equal(proxy.events[0].upstreamStatus,200);assert.deepEqual(proxy.events[0].responseItemIds,['owned-item']);proxy.clear();assert.equal((await reply).Items[0].Id,'owned-item');assert.equal(proxy.events[0].delivery,'response-delivered');assert(proxy.events[0].releasedAt>=proxy.events[0].responseReceivedAt);
});
test('fixture WebSocket drop closes only established upgrades and preserves an outstanding HTTP response',async t=>{
 const {proxy,pending}=await fixture(t),fault=proxy.set({pattern:'^/socket-fault$',kind:'status',status:503,times:1});
 const rejected=await within(new Promise((resolve,reject)=>{const request=http.get(proxy.base+'socket-fault',{headers:{Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Version':'13','Sec-WebSocket-Key':crypto.randomBytes(16).toString('base64')}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks)}));});request.on('error',reject);}),10000,'Waiting for rejected WebSocket upgrade');assert.equal(rejected.status,503);assert.equal(rejected.headers['x-velvetfin-test-fault'],String(fault.id));assert.equal(proxy.events[0].responseSha256,crypto.createHash('sha256').update(rejected.body).digest('hex'));
 const socket=new WebSocket(proxy.base.replace(/^http/,'ws')+'socket?ApiKey=fixture-token');socket.addEventListener('error',()=>{});await within(new Promise((resolve,reject)=>{socket.addEventListener('message',event=>{try{assert.equal(event.data,'hello');resolve();}catch(error){reject(error);}});}),10000,'Waiting for WebSocket message');
 const httpReply=fetch(proxy.base+'pending').then(response=>response.text());await until(pending);const closed=new Promise(resolve=>socket.addEventListener('close',resolve)),drop=proxy.dropWebSockets();assert.equal(drop.count,1);assert(drop.connections[0].establishedAt);assert(drop.connections[0].backendBytes>0);assert(!drop.connections[0].path.includes('fixture-token'));await within(closed,10000,'Waiting for WebSocket close');pending().end('HTTP remained alive');assert.equal(await httpReply,'HTTP remained alive');assert.equal(proxy.dropWebSockets().count,0);assert.equal((await fetch(proxy.base+'after')).status,200);
 const next=new WebSocket(proxy.base.replace(/^http/,'ws')+'socket');next.addEventListener('error',()=>{});await within(new Promise(resolve=>next.addEventListener('message',resolve)),10000,'Waiting for next WebSocket message');assert.equal(proxy.dropWebSockets().count,1);
});
test('endpoint error accounting requires the exact marked injected operation and leaves stock errors blocking',()=>{
 const {errorAccounting}=require('../../plugin/tools/rig/e2e/endpoint-corpus'),url='http://127.0.0.1:8197/Velvetfin/Settings',rule={id:7},bodyHash=crypto.createHash('sha256').update('controlled fault body').digest('hex'),fault={ruleId:7,path:'/Velvetfin/Settings',status:503,kind:'status',injected:true,at:100,respondedAt:101,responseSha256:bodyHash},response={url,status:503,faultId:'7',at:102,sha256:bodyHash};
 const page={badResponses:[{url,status:503,at:103}],console:[{type:'error',text:'Failed to load resource: the server responded with a status of 503 (Service Unavailable)',url,at:103}],exceptions:[],expectedNativeWindows:[],expectedNativeAuthWindows:[],nativeTraffic:[]},record={endpoint:'settings',variant:1,during:{rejections:[]}},starts={console:0,responses:0,exceptions:0};
 assert.equal(errorAccounting(page,record,rule,[fault],[response],starts).unexpected.length,0);
 for(const bad of [{...response,faultId:null},{...response,url:url+'/other'},{...response,status:401},{...response,at:5000},{...response,sha256:'wrong-body'}])assert(errorAccounting(page,record,rule,[fault],[bad],starts).unexpected.length>0);
 assert(errorAccounting({...page,exceptions:[{text:'Response',at:103}]},record,rule,[fault],[response],starts).unexpected.some(row=>row.kind==='exception'));
 const stock={...page,badResponses:[{url:'http://127.0.0.1:8197/Items/private/Ancestors',status:401,at:103}],console:[]};assert(errorAccounting(stock,record,rule,[fault],[response],starts).unexpected.some(row=>row.kind==='HTTP'));
});

test('WebSocket diagnostic receipts redact credentials and still block an unmatched native error',()=>{
 const {errorAccounting}=require('../../plugin/tools/rig/e2e/endpoint-corpus');
 const url='ws://127.0.0.1:8197/socket?ApiKey=fixture-placeholder&format=json';
 const entry={type:'error',text:"WebSocket connection to '"+url+"' failed: Error during WebSocket handshake: Unexpected response code: 503",url:'http://127.0.0.1:8197/web/node_modules.%40jellyfin.sdk.bundle.js?fixture',at:103,arguments:[]};
 const page={badResponses:[],console:[entry],exceptions:[]},record={endpoint:'session',variant:1,sockets:[]};
 const accounting=errorAccounting(page,record,{id:7},[],[],{console:0,responses:0,exceptions:0});
 assert.equal(accounting.intentional.length,0);
 assert.deepEqual(accounting.unexpected,[{kind:'console',entry:{...entry,text:entry.text.replace('fixture-placeholder','REDACTED')}}]);
 assert.match(page.console[0].text,/fixture-placeholder/);
 const redactedUrl=url.replace('fixture-placeholder','REDACTED');
 const fault={ruleId:7,websocket:true,injected:true,status:503,path:'/socket?ApiKey=REDACTED&format=json',at:100,respondedAt:102};
 const response={url:redactedUrl,websocket:true,status:503,faultId:'7'};
 record.sockets=[{url:redactedUrl}];
 const matched=errorAccounting(page,record,{id:7},[fault],[response],{console:0,responses:0,exceptions:0});
 assert.equal(matched.unexpected.length,0);
 assert.equal(matched.intentional.length,1);
 assert.deepEqual(matched.intentional[0].entry,accounting.unexpected[0].entry);
});

test('native WebSocket response receipts preserve status and marker with a redacted address',async()=>{
 const {EventEmitter}=require('node:events');
 const {observeSocketResponses}=require('../../plugin/tools/rig/e2e/endpoint-corpus');
 const session=new EventEmitter(),commands=[],responses=[];
 const page={raw:{},context:{newCDPSession:async raw=>{assert.equal(raw,page.raw);return session;}}};
 session.send=async command=>commands.push(command);
 assert.equal(await observeSocketResponses(page,responses),session);
 assert.deepEqual(commands,['Network.enable']);
 session.emit('Network.webSocketCreated',{requestId:'socket-1',url:'ws://127.0.0.1:8197/socket?ApiKey=fixture-placeholder&format=json'});
 session.emit('Network.webSocketHandshakeResponseReceived',{requestId:'socket-1',response:{status:503,headers:{'Content-Type':'application/json','X-Velvetfin-Test-Fault':'7'}}});
 assert.equal(responses.length,1);
 const [{at,...response}]=responses;
 assert(Number.isFinite(at));
 assert.deepEqual(response,{url:'ws://127.0.0.1:8197/socket?ApiKey=REDACTED&format=json',method:'GET',websocket:true,status:503,faultId:'7',headers:{'content-type':'application/json','x-velvetfin-test-fault':'7'}});
});

test('endpoint failure retains a redacted stack and printable summary from a native diagnostic',()=>{
 const {retainFailure}=require('../../plugin/tools/rig/e2e/endpoint-corpus');
 const url='ws://127.0.0.1:8197/socket?access_token=fixture-placeholder';
 const message='native diagnostics: '+JSON.stringify([{kind:'console',entry:{url}}]);
 const error=new Error(message),record={};
 retainFailure(record,error);
 assert.equal(record.error,error.stack.replace('fixture-placeholder','REDACTED'));
 const summary=JSON.stringify({error:record.error.split('\n')[0]});
 assert.equal(JSON.parse(summary).error,'Error: '+message.replace('fixture-placeholder','REDACTED'));
 assert(!JSON.stringify(record).includes('fixture-placeholder'));
 assert(error.stack.includes('fixture-placeholder'));
});

test('only marked asset401/503 faults with an actual finished proxy body can correlate browser-discarded script bytes',()=>{
 const {errorAccounting}=require('../../plugin/tools/rig/e2e/endpoint-corpus'),url='http://127.0.0.1:8197/web/velvetfin/boot.js?v=fixture',empty=crypto.createHash('sha256').update('').digest('hex'),digest=crypto.createHash('sha256').update('owned fault body').digest('hex'),rule={id:9},starts={console:0,responses:0,exceptions:0};
 const fault={ruleId:9,method:'GET',kind:'status',path:'/web/velvetfin/boot.js?v=fixture',status:401,injected:true,at:100,respondedAt:101,responseBytes:16,responseSha256:digest,bodyDigestHeader:digest,responseHeaders:{'x-velvetfin-test-fault':'9','x-velvetfin-test-body-sha256':digest},responseFinished:true,responseFinishedAt:102,proxyWrittenBytes:16,proxyWrittenSha256:digest};
 const response={url,method:'GET',status:401,faultId:'9',at:103,bytes:0,sha256:empty,headers:{'x-velvetfin-test-fault':'9','x-velvetfin-test-body-sha256':digest}},record={endpoint:'assets',variant:0,during:{rejections:[]}},page={badResponses:[{url,status:401,at:104}],console:[],exceptions:[]};
 const check=(f=fault,r=response,c=record)=>errorAccounting(page,c,rule,[f],[structuredClone(r)],starts);
 const valid=check();assert.equal(valid.unexpected.length,0);const proof=valid.intentional[0].consumer.bodyProof;assert.equal(proof.browserBytes,0);assert.equal(proof.browserSha256,empty);assert.equal(proof.proxyWrittenBytes,16);assert.match(proof.bytesMeaning,/not received or read/);
 for(const f of [{...fault,responseFinished:false},{...fault,responseFinishedAt:99},{...fault,proxyWrittenBytes:0},{...fault,proxyWrittenSha256:empty},{...fault,bodyDigestHeader:empty},{...fault,path:'/web/velvetfin/other.js?v=fixture'},{...fault,error:'socket closed before finish'}])assert(check(f).unexpected.length>0);
 for(const r of [{...response,faultId:'8'},{...response,url:url+'-other'},{...response,headers:{...response.headers,'x-velvetfin-test-fault':'8'}},{...response,headers:{...response.headers,'x-velvetfin-test-body-sha256':empty}},{...response,bytes:1},{...response,sha256:digest},{...response,status:503}])assert(check(fault,r).unexpected.length>0);
 assert(check(fault,response,{...record,endpoint:'settings'}).unexpected.length>0);assert(check(fault,response,{...record,variant:2}).unexpected.length>0);
 const retryFault={...fault,status:503},retryResponse={...response,status:503};const retry=errorAccounting({...page,badResponses:[{url,status:503,at:104}]},{...record,variant:1},rule,[retryFault],[retryResponse],starts);assert.equal(retry.unexpected.length,0);
});
