/* Exact provisional native-auth joins. Release verification independently
 * re-reads every artifact and must reproduce these indices. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {isLogoutScript,LOGOUT_SCRIPT}=require('./native-auth-observer');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const one=(rows,predicate)=>{const found=(Array.isArray(rows)?rows:[]).filter(predicate);return found.length===1?found[0]:null;};
const uid=value=>String(value||'').replace(/-/g,'').toLowerCase();
function uniqueNearest(rows,at){const found=[...rows].sort((a,b)=>Math.abs(a.at-at)-Math.abs(b.at-at));return found.length&&(!found[1]||Math.abs(found[0].at-at)<Math.abs(found[1].at-at))?found[0]:null;}
function pairFailedSockets(rows,events){const selected=[];for(const row of rows){const match=uniqueNearest(events.filter(x=>x.tokenSha256===row.tokenSha256&&Math.abs(x.at-row.at)<100),row.at);if(!match||selected.includes(match.index))return null;selected.push(match.index);}return selected;}
function literalNullEvidence(value){const sentinel=sha(Buffer.from('null'));return Array.isArray(value?.tokenHashes)&&value.tokenHashes.length===1&&value.tokenHashes[0]===sentinel&&Array.isArray(value.issuedTokenHashes)&&!value.issuedTokenHashes.includes(sentinel)&&['sdkHeaderSource','logoutAncestor','pre200','post401','sameIdentity','afterRevoke','insideCompletedLogout','laterActorRecovery'].every(key=>value[key]===true);}
function logoutControlMatches(action,base,firstRevoke,readBody){try{const before=action.preRevocationControl,after=action.revocationControl,body=readBody(before);return before.method==='GET'&&after.method==='GET'&&before.url===after.url&&after.url===base+'Users/'+action.userId&&before.status===200&&after.status===401&&uid(before.userId)===uid(action.userId)&&uid(body.Id)===uid(action.userId)&&before.tokenSha256===action.tokenSha256&&after.tokenSha256===action.tokenSha256&&!!before.deviceIdSha256&&before.deviceIdSha256===after.deviceIdSha256&&!!before.headerSha256&&JSON.stringify(before.headerSha256)===JSON.stringify(after.headerSha256)&&action.start<=before.startedAt&&before.startedAt<=before.completedAt&&before.completedAt<=firstRevoke&&action.start<=after.startedAt&&after.startedAt<=after.completedAt&&after.completedAt<=action.completedAt;}catch{return false;}}
function accountSwitchMatches(actors,bootstrap,action,later,header,request,revokes){
 if(!Array.isArray(actors)||actors.length!==2||actors.some(actor=>!/^[a-f0-9]{32}$/.test(uid(actor))))return false;
 const [first,second]=actors.map(uid),authorization=header.headerSha256?.authorization,device=action.preRevocationControl?.deviceIdSha256;
 return first!==second&&first===uid(bootstrap.userId)&&first===uid(action.userId)&&second===uid(later.userId)
  &&action.tokenSha256===bootstrap.tokenSha256&&/^[a-f0-9]{64}$/.test(authorization||'')
  &&/^[a-f0-9]{64}$/.test(device||'')&&device===header.deviceIdSha256&&device===request.deviceIdSha256
  &&authorization===request.headerSha256?.authorization&&header.queryParameters?.length===0&&request.queryParameters?.length===0
  &&request.tokens?.length===1&&request.tokens[0].header==='authorization'&&request.tokens[0].sha256===header.tokens[0]?.sha256
  &&!!request.frameId&&!!request.loaderId&&revokes.some(revoke=>revoke.frameId===request.frameId&&revoke.loaderId===request.loaderId);
}

const API_CLIENT='native:node_modules.jellyfin-apiclient.bundle.js';
const API_CLIENT_SHA='e1559b790ac04421e7ccb8e35d2476d8f144daf77c9aa5ddd241f59389bcd44b';
const DELEGATION_INDEX=5;
const LOGOUT_PREFIX=[
 ['instrumentation','window.fetch',11,241],
 [API_CLIENT,'k',1,11095],
 [API_CLIENT,'value',1,14706],
 [API_CLIENT,'value',1,15701],
 [API_CLIENT,'value',1,16587]
];

function logoutSources(summary){
 const pins=require('./native-auth-audit').pins;
 if(summary.runtimeVersion==='12.2')return {pins,caller:['P',224952,230393]};
 const root=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..');
 const registry=require(process.env.VELVETFIN_RIG_RUNTIME_REGISTRY||path.join(root,'tools/rig/runtime-registry.json'));
 const proof=registry.nativeLogoutProof?.[summary.runtimeVersion];
 const runtime=one(registry.servers,row=>row.minor===summary.runtimeVersion&&row.channel==='stable'&&row.required===true);
 if(!proof||!runtime||path.resolve(summary.runtime)!==path.resolve(root,runtime.runtime)||
    path.resolve(summary.nativeWebProfile.sourceWebroot)!==path.join(path.resolve(summary.runtime),'jellyfin-web'))return null;
 return {pins:{...pins,sdk:proof.sdk,main:proof.main},caller:[proof.delegationFunction||'P',...proof.delegationColumns]};
}

function delegationLocation(source){
 const text=source.toString('utf8');
 const matches=[...text.matchAll(/function wrapLogout\(\s*client\s*,\s*original\s*,\s*(?:owns|isCurrent)\s*,\s*reconcile\s*\)\s*\{/g)];
 if(matches.length!==1)return null;
 const open=matches[0].index+matches[0][0].length-1;
 let depth=0,quote=null,escape=false,end=-1;
 for(let i=open;i<text.length;i++){
  const ch=text[i];
  if(escape){escape=false;continue;}
  if(quote){if(ch==='\\')escape=true;else if(ch===quote)quote=null;continue;}
  if(ch==="'"||ch==='"'){quote=ch;continue;}
  if(ch==='{')depth++;
  else if(ch==='}'&&!--depth){end=i;break;}
 }
 if(end<0)return null;
 const calls=[...text.slice(open+1,end).matchAll(/return original\.apply\(\s*this\s*,\s*args\s*\)/g)];
 if(calls.length!==1)return null;
 const prefix=text.slice(0,open+1+calls[0].index+'return original.'.length).split(/\r?\n/);
 return {line:prefix.length-1,column:prefix.at(-1).length};
}

function installedSource(source,dll){
 const marker=Buffer.from('Velvetfin.velvetfin.js\0'),nameAt=dll.indexOf(marker);
 if(dll.toString('ascii',0,2)!=='MZ'||nameAt<0||dll.indexOf(marker,nameAt+1)>=0)return false;
 const length=Buffer.alloc(4);length.writeUInt32LE(source.length);
 const resource=Buffer.concat([length,source]),assetAt=dll.indexOf(resource);
 return assetAt>=0&&dll.indexOf(resource,assetAt+1)<0;
}

// Only the revocation POST can carry one verified Velvetfin frame. Every
// frame in either POST must still belong to the active native document.
function revokeStack(initiator,scriptFor,isCurrent){
 let stack=initiator?.stack,depth=0;
 if(initiator?.type!=='script'||!stack)return false;
 while(stack){
  if(++depth>64||!Array.isArray(stack.callFrames)||!stack.callFrames.length)return false;
  if(!stack.callFrames.every((frame,index)=>{
   const script=scriptFor(frame,index,depth);
   return script&&script.url===frame.url&&Number.isInteger(frame.lineNumber)&&Number.isInteger(frame.columnNumber)&&isCurrent(script);
  }))return false;
  stack=stack.parent;
 }
 return true;
}

function wrappedRevokeFrame(initiator,scripts,ownedScripts,isCurrent,caller){
 const after=[['main',caller[0],1,caller[1]],['main','s.logout',1,caller[2]]];
 const frames=initiator?.stack?.callFrames;
 if(!Array.isArray(frames)||frames.length<DELEGATION_INDEX+1+after.length)return null;
 const delegation=frames[DELEGATION_INDEX],owned=ownedScripts.get(delegation?.scriptId);
 if(!owned||delegation.functionName!==''||delegation.lineNumber!==owned.line||delegation.columnNumber!==owned.column)return null;
 const matches=(frame,[kind,name,line,column])=>{
  const script=scripts.get(frame?.scriptId);
  return script?.kind===kind&&(kind!==API_CLIENT||script.sha256===API_CLIENT_SHA)&&
   frame.functionName===name&&frame.lineNumber===line&&frame.columnNumber===column;
 };
 if(!LOGOUT_PREFIX.every((expected,i)=>matches(frames[i],expected))||
    !after.every((expected,i)=>matches(frames[DELEGATION_INDEX+1+i],expected)))return null;
 return revokeStack(initiator,(frame,index,depth)=>depth===1&&index===DELEGATION_INDEX?owned:scripts.get(frame?.scriptId),isCurrent)
  ?owned.frame:null;
}

function matchingRevoke(row,action){
 const {revoke,response,browser,header,frame}=row,before=action.preRevocationControl;
 // Use Chromium's network clock for revocation and host delivery times for the observation join.
 const start=revoke.wallTime*1000,finish=start+(response.timestamp-revoke.timestamp)*1000;
 const fingerprint=before?.headerSha256?.authorization,device=before?.deviceIdSha256;
 const validHash=value=>/^[a-f0-9]{64}$/.test(value||'');
 const exactAuthorization=value=>value?.authorization===fingerprint&&Object.keys(value??{}).length===1;
 const provesActor=value=>Array.isArray(value.queryParameters)&&value.queryParameters.length===0&&
  value.deviceIdSha256===device&&exactAuthorization(value.headerSha256)&&
  Array.isArray(value.tokens)&&value.tokens.length===1&&Object.keys(value.tokens[0]).length===2&&
  value.tokens[0].header==='authorization'&&value.tokens[0].sha256===action.tokenSha256;
 return !!(frame&&frame===revoke.frameId&&revoke.loaderId&&revoke.requestId&&browser.requestGuid&&
  response.status===204&&response.url===revoke.url&&response.frameId===frame&&response.loaderId===revoke.loaderId&&
  [revoke.wallTime,revoke.timestamp,response.timestamp,revoke.at,browser.at,header.at,finish].every(Number.isFinite)&&
  action.start<=start&&start<=finish&&finish<=action.completedAt&&
  browser.method==='POST'&&browser.url===revoke.url&&browser.status===204&&browser.body===null&&Math.abs(browser.at-revoke.at)<100&&
  header.method==='POST'&&header.url===revoke.url&&Math.abs(header.at-browser.at)<100&&
  validHash(fingerprint)&&validHash(device)&&validHash(action.tokenSha256)&&exactAuthorization(before?.headerSha256)&&provesActor(header)&&provesActor(revoke));
}

function classify(raw,bootstrap,{output,summary,accountSwitch}={}){
 const result={startup:[],logout:[]};try{
  const actions=raw.authenticationActions||[];
  // The source joins can only qualify a completed native transition.
  if(!actions.some(action=>action?.completed===true&&(action.kind==='sign-in'||action.kind==='sign-out')))return result;
  const trace=raw.nativeAuthTrace,profile=summary.nativeWebProfile,base=`http://127.0.0.1:${summary.port}${summary.baseUrl}/`;
  const sources=logoutSources(summary);
  if(!sources||trace?.schema!=='native-auth-cdp/v2'||trace.browserVersion!=='151.0.7922.34'||trace.errors?.length||raw.nativeAuthTraceError||!output||!Array.isArray(profile?.files))return result;
  const parsedHash=trace.sourceProof==='script-parsed-sha256/v1';
  if(Object.hasOwn(trace,'sourceProof')&&!parsedHash)return result;
  const allCommands=[...(trace.commands||[]),...(trace.closeCapture?.commands||[])];
  const allScripts=[...(trace.scripts||[]),...(trace.closeCapture?.scripts||[])];
  if(parsedHash&&allCommands.some(row=>row.method==='Debugger.getScriptSource')||
   !parsedHash&&allScripts.some(row=>Object.hasOwn(row,'scriptParsed')))return result;
  const read=ref=>{if(!ref||!/^native-auth-bytes-[a-f0-9]{64}\.bin$/.test(ref.path)||ref.path!==`native-auth-bytes-${ref.sha256}.bin`)throw Error('bad artifact');const bytes=fs.readFileSync(path.join(output,ref.path));if(bytes.length!==ref.byteLength||sha(bytes)!==ref.sha256)throw Error('artifact mismatch');return bytes;};
  const readBody=row=>{if(!row?.bodyArtifact||path.basename(row.bodyArtifact.path)!==row.bodyArtifact.path)throw Error('bad body');const bytes=fs.readFileSync(path.join(output,row.bodyArtifact.path));if(bytes.length!==row.byteLength||sha(bytes)!==row.sha256||row.bodyArtifact.sha256!==row.sha256||row.bodyArtifact.byteLength!==row.byteLength)throw Error('body mismatch');return JSON.parse(bytes);};
  const first=Math.min(...trace.documentRequests.map(row=>row.at));for(const [method,params] of [['Runtime.enable',{}],['Debugger.enable',{}],['Debugger.setAsyncCallStackDepth',{maxDepth:32}],['Page.enable',{}],['Network.enable',{}]]){const command=one(trace.commands,x=>x.method===method&&x.sessionId===trace.sessionId&&JSON.stringify(x.params)===JSON.stringify(params));if(!command||command.error||!command.response||command.completedAt>first)return result;}
  const creator=trace.instrumentation.creator;if(path.basename(creator.path)!=='metrics.js'||sha(fs.readFileSync(creator.path))!==creator.sha256||sha(read(trace.instrumentation.sourceArtifact))!==trace.instrumentation.sha256)return result;
  let dll;
  const installedDll=()=>{
   if(dll!==undefined)return dll;
   dll=null;
   try{if(trace.installedPlugin?.sha256===summary.pluginDllSha256)dll=read(trace.installedPlugin);}catch{}
   return dll;
  };
  const scripts=new Map(),ownedScripts=new Map();for(const script of trace.scripts){try{
   const command=one(trace.commands,x=>x.method==='Debugger.getScriptSource'&&x.sessionId===trace.sessionId&&x.params?.scriptId===script.scriptId);
   const context=one(trace.contexts,x=>x.id===script.executionContextId);
   if(script.sessionId!==trace.sessionId||!context?.auxData?.isDefault)continue;
   let source;
   if(!parsedHash){
    if(!command||command.error)continue;
    source=Buffer.from(JSON.parse(read(command.responseArtifact)).scriptSource);
    if(sha(source)!==script.sha256)continue;
   }
   const frame=context.auxData.frameId,navs=trace.frameNavigations.filter(x=>x.frameId===frame&&x.at<=context.at),nav=navs.sort((a,b)=>b.at-a.at)[0],doc=nav&&one(trace.documentRequests,x=>x.frameId===frame&&x.loaderId===nav.loaderId&&x.method==='GET');if(!nav||nav.parentId||!doc||!new URL(nav.url).href.startsWith(base+'web'))continue;
   if(trace.contextEvents.some(x=>x.at>=context.at&&x.at<=script.at&&(x.kind==='cleared'||x.kind==='destroyed'&&x.executionContextId===context.id))||trace.frameNavigations.some(x=>x.frameId===frame&&x.at>nav.at&&x.at<=script.at))continue;
   if(parsedHash){
    if(script.kind==='instrumentation')source=read(trace.instrumentation.sourceArtifact);
    else{
     const served=trace.sources.filter(row=>row.kind===script.kind&&row.url===script.url&&row.status===200&&
      row.sha256===script.sha256&&row.bytes===read(row.bodyArtifact).length&&
      one(trace.sourceResponses,response=>response.requestId===row.nativeRequestId&&response.url===row.url&&
       response.status===200&&response.frameId===frame&&response.loaderId===nav.loaderId&&response.at>=doc.at&&response.at<=script.at));
     if(served.length!==1)continue;
     source=read(served[0].bodyArtifact);
    }
    const parsed=script.scriptParsed;
    const fields=['hash','startLine','startColumn','endLine','endColumn','length','isLiveEdit'];
    const text=source.toString('utf8');
    const lines=text.split(/\r\n|[\n\r\u2028\u2029]/);
    if(!parsed||Object.keys(parsed).some(key=>!fields.includes(key))||
     !/^[a-f0-9]{64}$/.test(parsed.hash||'')||parsed.hash!==script.sha256||sha(source)!==parsed.hash||
     Object.hasOwn(parsed,'isLiveEdit')&&parsed.isLiveEdit!==false||
     ['startLine','startColumn','endLine','endColumn'].some(key=>!Number.isInteger(parsed[key])||parsed[key]<0)||
     parsed.startLine!==0||parsed.startColumn!==0||!Buffer.from(text).equals(source)||
     parsed.endLine!==lines.length-1||parsed.endColumn!==lines.at(-1).length||
     Object.hasOwn(parsed,'length')&&(!Number.isInteger(parsed.length)||parsed.length!==text.length)||
     !Number.isFinite(script.at)||!Number.isFinite(context.at)||context.at>script.at)continue;
   }
   const provenance={...script,frame,loader:nav.loaderId,contextAt:context.at};
   if(script.kind===LOGOUT_SCRIPT){
    const assembly=installedDll(),location=delegationLocation(source),navUrl=new URL(nav.url),documentUrl=navUrl.origin+navUrl.pathname;
    if(!assembly||!location||!isLogoutScript(new URL(script.url),new URL(base))||!installedSource(source,assembly)||
       ![base+'web',base+'web/',base+'web/index.html'].includes(documentUrl)||documentUrl!==doc.url||
       !one(navs,x=>x.at===nav.at)||!one(trace.scripts,x=>x.scriptId===script.scriptId)||
       !Number.isFinite(script.at)||!Number.isFinite(context.at)||context.at>script.at||
       !parsedHash&&(!Number.isFinite(command.startedAt)||!Number.isFinite(command.completedAt)||command.startedAt<script.at||command.completedAt<command.startedAt))continue;
    const served=one(trace.sources,x=>x.kind===LOGOUT_SCRIPT&&!x.error&&x.url===script.url&&x.status===200&&
     x.sha256===script.sha256&&x.bytes===source.length&&one(trace.sourceResponses,r=>r.requestId===x.nativeRequestId&&
      r.url===x.url&&r.status===200&&r.frameId===frame&&r.loaderId===nav.loaderId&&r.at>=doc.at&&r.at<=script.at)&&read(x.bodyArtifact).equals(source));
    if(served)ownedScripts.set(script.scriptId,{...provenance,...location});
    continue;
   }
   if(script.kind==='instrumentation'){if(script.url!==trace.instrumentation.url||!source.equals(read(trace.instrumentation.sourceArtifact)))continue;}
   else{const filename=decodeURIComponent(new URL(script.url).pathname).split('/').pop(),entry=one(profile.files,x=>x.path===filename);if(!entry||new URL(script.url).origin!==new URL(base).origin||decodeURIComponent(new URL(script.url).pathname)!==new URL(base).pathname+'web/'+filename)continue;const runtime=fs.readFileSync(path.join(profile.sourceWebroot,filename)),pin=sources.pins[script.kind];if(sha(runtime)!==entry.sourceSha256||entry.sourceSha256!==entry.configuredSha256||pin&&pin!==entry.sourceSha256||sha(source)!==entry.sourceSha256||source.length!==entry.bytes)continue;const served=trace.sources.filter(x=>x.kind===script.kind&&x.url===script.url&&x.status===200&&one(trace.sourceResponses,r=>r.requestId===x.nativeRequestId&&r.url===x.url&&r.status===200&&r.frameId===frame&&r.loaderId===nav.loaderId&&r.at>=doc.at&&r.at<=script.at)&&read(x.bodyArtifact).equals(source));if(served.length!==1)continue;}
   scripts.set(script.scriptId,provenance);
  }catch{continue;}}
  const resolved=require('./native-auth-audit').resolvedInitiator;
  const sourceFrame=(event,required)=>{const initiator=resolved(event);let stack=initiator?.stack,depth=0,seen=false,frame;while(stack){if(++depth>64||!Array.isArray(stack.callFrames)||!stack.callFrames.length)return null;for(const item of stack.callFrames){const script=scripts.get(item.scriptId);if(!script||script.url!==item.url||!Number.isInteger(item.lineNumber)||!Number.isInteger(item.columnNumber))return null;seen ||= script.kind===required;frame ||= script.frame;if(script.frame!==frame)return null;}stack=stack.parent;}return seen?frame:null;};
  const logoutAncestor=event=>{let stack=resolved(event)?.stack;while(stack){if(stack.callFrames?.some(frame=>frame.functionName==='s.logout'&&scripts.get(frame.scriptId)?.kind==='main'&&scripts.get(frame.scriptId)?.url===frame.url))return true;stack=stack.parent;}return false;};
  const requests=raw.requests||[],headers=raw.authenticationRequests||[],sockets=trace.sockets||[];
  const hasToken=(row,token)=>Array.isArray(row?.tokens)&&row.tokens.length>0&&row.tokens.every(x=>x.sha256===token);
  const browserSockets=raw.sockets||[],authSockets=raw.authenticationSockets||[];
  const hasSocketGuid=[...browserSockets,...authSockets].some(row=>Object.hasOwn(row,'playwrightGuid'));
  const uniqueSocketGuids=rows=>rows.every(({playwrightGuid:id})=>typeof id==='string'&&!!id&&id===id.trim())
   &&new Set(rows.map(row=>row.playwrightGuid)).size===rows.length;
  const socketGuidsValid=!hasSocketGuid||(uniqueSocketGuids(browserSockets)&&uniqueSocketGuids(authSockets));
  const authenticatedSocket=(browser,native,token)=>{
   if(!hasSocketGuid)return uniqueNearest(authSockets.filter(row=>Math.abs(row.at-native.at)<100&&row.url===native.url&&hasToken(row,token)),native.at);
   if(!socketGuidsValid)return null;
   const auth=authSockets.find(row=>row.playwrightGuid===browser.playwrightGuid);
   return auth&&auth.url===native.url&&hasToken(auth,token)&&Math.abs(auth.at-browser.createdAt)<100?auth:null;
  };
  const documentAt=(frame,at)=>{const events=(trace.frameNavigations||[]).filter(x=>x.frameId===frame&&Number.isFinite(x.at)&&x.at<=at).sort((a,b)=>b.at-a.at);return events.length&&(!events[1]||events[0].at>events[1].at)&&events[0].loaderId?events[0].loaderId:null;};
  const sourceDocument=(row,frame,loader)=>{const stack=resolved(row)?.stack,first=stack?.callFrames?.[0],script=first&&scripts.get(first.scriptId),context=script&&one(trace.contexts,x=>x.id===script.executionContextId);return !!(context&&Number.isFinite(context.at)&&context.at<=row.at&&context.auxData?.frameId===frame&&documentAt(frame,context.at)===loader&&!trace.contextEvents.some(x=>x.at>=context.at&&x.at<=row.at&&(x.kind==='cleared'||x.kind==='destroyed'&&x.executionContextId===context.id)));};
  const currentFor=revoke=>script=>script.frame===revoke.frameId&&script.loader===revoke.loaderId&&
   [script.contextAt,script.at,revoke.at].every(Number.isFinite)&&script.contextAt<=script.at&&script.at<=revoke.at&&
   documentAt(revoke.frameId,script.contextAt)===revoke.loaderId&&documentAt(revoke.frameId,revoke.at)===revoke.loaderId&&
   !trace.contextEvents.some(x=>x.at>=script.contextAt&&x.at<=revoke.at&&
    (x.kind==='cleared'||x.kind==='destroyed'&&x.executionContextId===script.executionContextId));
  // Separate, narrower branch for the Native React Query refresh. Source,
  // header and actor evidence are joined from raw records, never caller flags.
  const asyncRefresh=(browser,header,cdp,action,later)=>{try{
   const literal=sha(Buffer.from('null')),device=action.preRevocationControl.deviceIdSha256,frame=sourceFrame(cdp,'sdk'),loader=documentAt(frame,cdp.at),chain=[];let stack=resolved(cdp)?.stack;
   while(stack){chain.push(...stack.callFrames);stack=stack.parent;}
   // CDP coordinates are zero-based. Ordered anchors follow the captured
   // XHR -> SDK -> React Query -> MUI async chain in pinned source bytes.
   const ordered=[['instrumentation','XMLHttpRequest.send',12,225],['axios','xhr',1,47637],['axios','Mr',1,73137],['sdk','',1,30498],['sdk','',1,611583],['sdk','',1,618061],['sdk','value',1,618036],['native:78701.10911a248782664da343.chunk.js','queryFn',0,78612]];let position=-1;
   for(const [kind,fn,line,column] of ordered){position=chain.findIndex((f,i)=>i>position&&scripts.get(f.scriptId)?.kind===kind&&f.functionName===fn&&f.lineNumber===line&&f.columnNumber===column);if(position<0)return false;}
   const exact=(kind,digest)=>chain.some(f=>scripts.get(f.scriptId)?.kind===kind&&scripts.get(f.scriptId)?.sha256===digest);
   if(browser.url!==base+'System/Info'||browser.body!==null||header.queryParameters.length||cdp.queryParameters.length||header.tokens.length!==1||header.tokens[0].header!=='authorization'||header.tokens[0].sha256!==literal||actions.some(x=>x.tokenSha256===literal)||logoutAncestor(cdp)||!frame||frame!==cdp.frameId||!loader||loader!==cdp.loaderId||!sourceDocument(cdp,frame,loader))return false;
   const chunk='native:78701.10911a248782664da343.chunk.js';
   const mui=chain.slice(position+1).some(f=>scripts.get(f.scriptId)?.kind==='native:node_modules.@mui.material.bundle.js'&&f.functionName==='value'&&f.lineNumber===0&&f.columnNumber===108132)&&exact('native:node_modules.@mui.material.bundle.js','847f30b3ac3d7a6f6eddab89f1ddf4d1c89dacc399d21b6c448455f97db7649d');
   const hasAnchor=(s,column)=>s?.callFrames?.some(f=>scripts.get(f.scriptId)?.kind===chunk&&f.functionName===''&&f.lineNumber===0&&f.columnNumber===column);
   let resize=false,part=resolved(cdp)?.stack;while(part){if(part.description==='postMessage'&&hasAnchor(part,71595)&&part.parent?.description==='requestAnimationFrame'&&hasAnchor(part.parent,71193)&&chain.indexOf(part.callFrames.find(f=>scripts.get(f.scriptId)?.kind===chunk&&f.functionName===''&&f.lineNumber===0&&f.columnNumber===71595))>position)resize=true;part=part.parent;}
   resize=resize&&chain.every(f=>{const kind=scripts.get(f.scriptId)?.kind;return kind==='instrumentation'||kind==='axios'||kind==='sdk'||kind?.startsWith('native:');});
   if(!exact(chunk,'e1d543f94450b1d8d58f5021527b42d36675798064df2e7702c6a37d74ec6e08')||!(mui||resize))return false;
   // Async scheduling may insert additional Native frames, but every frame
   // must remain source-verified in the current default document/context.
   const allCurrent=(row,f,l)=>{let stack=resolved(row)?.stack;if(!stack||!sourceFrame(row,'sdk'))return false;while(stack){for(const item of stack.callFrames){const s=scripts.get(item.scriptId),c=s&&one(trace.contexts,x=>x.id===s.executionContextId);if(!c||!c.auxData?.isDefault||c.auxData.frameId!==f||c.at>row.at||documentAt(f,c.at)!==l||trace.contextEvents.some(x=>x.at>=c.at&&x.at<=row.at&&(x.kind==='cleared'||x.kind==='destroyed'&&x.executionContextId===c.id)))return false;}stack=stack.parent;}return true;};
   if(!allCurrent(cdp,frame,loader))return false;
   const hashed=row=>row&&row.deviceIdSha256===device&&/^[a-f0-9]{64}$/.test(row.headerSha256?.authorization||'')&&Array.isArray(row.tokens)&&row.tokens.length===1&&row.tokens[0].header==='authorization';
   const bridge=(h,c)=>hashed(h)&&hashed(c)&&h.headerSha256.authorization===c.headerSha256.authorization;
   if(!bridge(header,cdp)||cdp.tokens[0].sha256!==literal||uid(later.userId)!==uid(action.userId))return false;
   const control=(token,predicate)=>requests.some(r=>{if(r.method!=='GET'||r.url!==browser.url||r.status!==200||r.body!==null)return false;const h=one(headers,x=>x.requestGuid===r.requestGuid),c=one(trace.requests,x=>x.requestId===r.nativeRequestId&&x.url===r.url&&x.method==='GET'),response=c&&one(trace.responses,x=>x.requestId===c.requestId&&x.status===200),f=c&&sourceFrame(c,'sdk'),l=f&&documentAt(f,c.at),start=c?.wallTime*1000,end=start+(response?.timestamp-c?.timestamp)*1000;return !!(Number.isFinite(start)&&Number.isFinite(end)&&start<=end&&Math.abs(r.at-start)<100&&predicate(start,end)&&h&&h.queryParameters?.length===0&&h.tokens?.length===1&&h.tokens[0].header==='authorization'&&h.tokens[0].sha256===token&&c&&c.queryParameters?.length===0&&bridge(h,c)&&c.tokens[0].sha256===token&&response&&f===frame&&c.frameId===f&&c.loaderId===l&&sourceDocument(c,f,l)&&allCurrent(c,f,l));});
   return control(action.tokenSha256,(start,end)=>end<action.start)&&control(later.tokenSha256,(start,end)=>start>=ready(later).auth.at&&end<=later.completedAt);
  }catch{return false;}};
  const ready=action=>{const auth=(raw.authenticationResponses||[]).filter(row=>{try{const body=readBody(row);return row.status===200&&uid(body.User?.Id)===uid(action.userId)&&uid(body.ServerId)===uid(bootstrap.serverId)&&sha(Buffer.from(body.AccessToken))===action.tokenSha256&&uid(row.fields?.userId)===uid(action.userId)&&uid(row.fields?.serverId)===uid(bootstrap.serverId)&&row.fields?.tokenSha256===action.tokenSha256&&row.at>=action.start&&row.at<=action.completedAt;}catch{return false;}});if(auth.length!==1)return null;
   const current=(raw.authenticationCurrentUsers||[]).filter(row=>{try{const body=readBody(row),h=one(headers,x=>x.requestGuid===row.requestGuid),b=one(requests,x=>x.requestGuid===row.requestGuid&&x.status===200),c=b&&one(trace.requests,x=>x.requestId===b.nativeRequestId&&x.url===row.url&&x.method==='GET'),r=c&&one(trace.responses,x=>x.requestId===c.requestId&&x.status===200);return uid(body.Id)===uid(action.userId)&&uid(row.userId)===uid(action.userId)&&hasToken(h,action.tokenSha256)&&c&&r&&row.at>=action.start&&row.at<=action.completedAt&&c.loaderId===documentAt(c.frameId,row.at);}catch{return false;}});if(!current.length)return null;
   const currentDocuments=current.map(row=>{const browser=one(requests,x=>x.requestGuid===row.requestGuid),request=browser&&one(trace.requests,x=>x.requestId===browser.nativeRequestId);return request&&[request.frameId,request.loaderId];}).filter(Boolean);
   const live=sockets.filter(row=>{const frame=sourceFrame(row,'sdk'),loader=documentAt(frame,row.at);
    const browser=one(browserSockets,x=>x.url?.split('?')[0]===row.url&&Math.abs(x.createdAt-row.at)<100&&(!x.closedAt||x.closedAt>action.completedAt)&&!x.errors?.length&&x.receivedFrames>0);
    return row.kind==='created'&&row.at>=action.start&&row.at<=action.completedAt&&!sockets.some(x=>x.kind==='closed'&&x.requestId===row.requestId&&x.at<=action.completedAt)&&hasToken(row,action.tokenSha256)&&row.url===base.replace('http:','ws:')+'socket'&&frame&&loader&&sourceDocument(row,frame,loader)&&currentDocuments.some(x=>x[0]===frame&&x[1]===loader)&&one(sockets,x=>x.kind==='handshake'&&x.requestId===row.requestId&&x.status===101&&x.at<=action.completedAt)&&sockets.some(x=>{try{return x.kind==='frame'&&x.requestId===row.requestId&&x.opcode===1&&x.at<=action.completedAt&&JSON.parse(x.payloadData).MessageType==='KeepAlive';}catch{return false;}})&&browser&&authenticatedSocket(browser,row,action.tokenSha256);
   });return live.length===1?{auth:auth[0],live:live[0]}:null;};
  for(const action of actions){if(action.kind!=='sign-in'||action.completed!==true||uid(action.nativeIdentity?.uid)!==uid(action.userId)||uid(action.nativeIdentity?.userId)!==uid(action.userId)||uid(action.nativeIdentity?.serverId)!==uid(bootstrap.serverId))continue;const recovery=ready(action);if(!recovery)continue;
   for(const created of sockets.filter(x=>x.kind==='created'&&x.tokens?.length===0&&x.url===base.replace('http:','ws:')+'socket'&&x.at>=action.start&&x.at<recovery.auth.at&&x.at<=action.completedAt)){
    if(!sourceFrame(created,'sdk')||created.at>=recovery.live.at)continue;const err=one(sockets,x=>x.kind==='error'&&x.requestId===created.requestId&&x.errorMessage==='Error during WebSocket handshake: Unexpected response code: 403'),socket=one((raw.sockets||[]).map((x,index)=>({...x,index})),x=>x.url===created.url&&Math.abs(x.createdAt-created.at)<100&&JSON.stringify(x.errors)===JSON.stringify(['Error during WebSocket handshake: Unexpected response code: 403'])),consoleRow=one((raw.console||[]).map((x,index)=>({...x,index})),x=>err&&x.type==='error'&&x.text.includes('Unexpected response code: 403')&&Math.abs(x.at-err.at)<100&&[...scripts.values()].some(s=>s.kind==='sdk'&&s.url===x.url));if(err&&socket&&consoleRow)result.startup.push({socketIndex:socket.index,errorIndex:0,consoleIndex:consoleRow.index,requestId:created.requestId});
   }
  }
  for(const action of actions){if(action.kind!=='sign-out'||action.completed!==true||uid(action.nativeBefore?.uid)!==uid(action.userId)||uid(action.nativeBefore?.serverId)!==uid(bootstrap.serverId)||action.remainingTokenSha256!==null)continue;
   const revokes=trace.requests.filter(x=>x.method==='POST'&&x.url===base+'Sessions/Logout'&&x.wallTime*1000>=action.start&&x.wallTime*1000<=action.completedAt),completed=[];
   for(const revoke of revokes){
    const response=one(trace.responses,x=>x.requestId===revoke.requestId&&[200,204].includes(x.status));
    const browser=one(requests,x=>x.nativeRequestId===revoke.requestId&&[200,204].includes(x.status));
    const header=browser&&one(headers,x=>x.requestGuid===browser.requestGuid);
    if(!response||!hasToken(header,action.tokenSha256))continue;
    const native=sourceFrame(revoke,'sdk')||sourceFrame(revoke,'main');
    const wrapped=!native&&ownedScripts.size&&wrappedRevokeFrame(resolved(revoke),scripts,ownedScripts,currentFor(revoke),sources.caller);
    if(native||wrapped)completed.push({revoke,response,browser,header,frame:native||wrapped,wrapped:!!wrapped});
   }
   if(!revokes.length||completed.length!==revokes.length)continue;
   const delegated=completed.filter(row=>row.wrapped);
   if(delegated.length){
    const companion=one(completed,row=>!row.wrapped),first=delegated[0];
    if(delegated.length!==1||completed.length!==2||!companion||first.revoke.requestId===companion.revoke.requestId||
       first.browser.requestGuid===companion.browser.requestGuid||first.frame!==companion.frame||
       first.revoke.loaderId!==companion.revoke.loaderId||!completed.every(row=>matchingRevoke(row,action))||
       !sourceFrame(companion.revoke,'sdk')||!revokeStack(resolved(companion.revoke),f=>scripts.get(f?.scriptId),currentFor(companion.revoke)))continue;
   }
   const later=actions.filter(x=>x.kind==='sign-in'&&x.completed===true&&x.start>=action.completedAt).sort((a,b)=>a.start-b.start)[0],control=action.revocationControl,before=action.preRevocationControl;if(!later||later.tokenSha256===action.tokenSha256||uid(later.nativeIdentity?.uid)!==uid(later.userId)||uid(later.nativeIdentity?.userId)!==uid(later.userId)||uid(later.nativeIdentity?.serverId)!==uid(bootstrap.serverId)||!ready(later)||control?.method!=='GET'||control.url!==base+'Users/'+action.userId||control.tokenSha256!==action.tokenSha256||control.status!==401||!(action.start<=control.startedAt&&control.startedAt<=control.completedAt&&control.completedAt<=action.completedAt)||before?.method!=='GET'||before.url!==control.url||before.status!==200||uid(before.userId)!==uid(action.userId)||before.tokenSha256!==action.tokenSha256||!before.deviceIdSha256||before.deviceIdSha256!==control.deviceIdSha256||!before.headerSha256||JSON.stringify(before.headerSha256)!==JSON.stringify(control.headerSha256)||!(action.start<=before.startedAt&&before.startedAt<=before.completedAt&&before.completedAt<=Math.min(...completed.map(x=>x.revoke.wallTime*1000))))continue;
   if(!logoutControlMatches(action,base,Math.min(...completed.map(x=>x.revoke.wallTime*1000)),readBody))continue;
   const revoked=Math.min(...completed.map(x=>x.revoke.wallTime*1000+(x.response.timestamp-x.revoke.timestamp)*1000));
   const tokenFromUrl=value=>{try{const u=new URL(value),values=[...u.searchParams].filter(([key])=>/^(?:api_?key|token|access_token)$/i.test(key));return values.length===0?null:values.length===1?sha(Buffer.from(values[0][1])):undefined;}catch{return undefined;}};
   const failed=sockets.filter(x=>x.kind==='created'&&x.url===base.replace('http:','ws:')+'socket'&&x.at>=revoked&&x.at<=action.completedAt&&Array.isArray(x.tokens)&&x.tokens.length<=1&&(!x.tokens.length||hasToken(x,action.tokenSha256))&&one(sockets,e=>e.kind==='error'&&e.requestId===x.requestId&&e.errorMessage==='Error during WebSocket handshake: Unexpected response code: 403'&&e.at>=x.at&&e.at<=action.completedAt));
   const browserSockets=(raw.sockets||[]).map((x,index)=>{const seen=uniqueNearest((raw.authenticationSockets||[]).map((event,i)=>({...event,index:i})).filter(event=>event.url===x.url?.split('?')[0]&&Math.abs(event.at-x.createdAt)<100),x.createdAt),tokenSha256=seen?.tokens?.length===0?null:seen?.tokens?.length===1?seen.tokens[0].sha256:undefined;return{index,at:x.createdAt,tokenSha256,seenIndex:seen?.index,row:x};}).filter(x=>x.row.url?.split('?')[0]===base.replace('http:','ws:')+'socket'&&JSON.stringify(x.row.errors)===JSON.stringify(['Error during WebSocket handshake: Unexpected response code: 403'])&&x.tokenSha256!==undefined&&Boolean(x.row.url.includes('?'))===Boolean(x.tokenSha256)),socketPairs=pairFailedSockets(failed.map(x=>({at:x.at,tokenSha256:x.tokens[0]?.sha256||null})),browserSockets);
   const authEvents=(raw.authenticationSockets||[]).map((x,index)=>({index,at:x.at,tokenSha256:x.tokens?.length===0?null:x.tokens?.length===1?x.tokens[0].sha256:undefined,row:x})).filter(x=>x.row.url===base.replace('http:','ws:')+'socket'&&x.tokenSha256!==undefined),authPairs=pairFailedSockets(failed.map(x=>({at:x.at,tokenSha256:x.tokens[0]?.sha256||null})),authEvents);
   const failedErrors=failed.map(x=>one(sockets,e=>e.kind==='error'&&e.requestId===x.requestId&&e.errorMessage==='Error during WebSocket handshake: Unexpected response code: 403'&&e.at>=x.at&&e.at<=action.completedAt)),consoleEvents=(raw.console||[]).map((x,index)=>{const match=String(x.text||'').match(/WebSocket connection to '([^']+)' failed:/);return{index,at:x.at,tokenSha256:match?tokenFromUrl(match[1]):undefined,row:x};}).filter(x=>x.row.type==='error'&&x.row.text.includes('Unexpected response code: 403')&&[...scripts.values()].some(s=>s.kind==='sdk'&&s.url===x.row.url)&&x.tokenSha256!==undefined),consolePairs=pairFailedSockets(failedErrors.map((x,i)=>({at:x.at,tokenSha256:failed[i].tokens[0]?.sha256||null})),consoleEvents);
   if(socketPairs&&authPairs&&consolePairs&&socketPairs.every((index,i)=>browserSockets.find(x=>x.index===index)?.seenIndex===authPairs[i]))for(let i=0;i<failed.length;i++){const created=failed[i],frame=sourceFrame(created,'sdk');if(frame&&completed.some(x=>x.frame===frame)&&sourceFrame(ready(later).live,'sdk')===frame)result.startup.push({socketIndex:socketPairs[i],errorIndex:0,consoleIndex:consolePairs[i],requestId:created.requestId,kind:'logout-retry'});}
   for(const browser of requests){
    const status=browser.status,legacySyncPlay=status===400&&summary.runtimeVersion==='12.0'&&
     Array.isArray(accountSwitch)&&accountSwitch.length===2&&browser.url===base+'SyncPlay/List';
    if(browser.method!=='GET'||status!==401&&!legacySyncPlay||![base+'System/Info',base+'UserViews',base+'SyncPlay/List'].includes(browser.url))continue;
    const header=one(headers,x=>x.requestGuid===browser.requestGuid),cdp=one(trace.requests,x=>x.requestId===browser.nativeRequestId&&x.url===browser.url&&x.method==='GET'),response=cdp&&one(trace.responses,x=>x.requestId===cdp.requestId&&x.status===status),frame=cdp&&sourceFrame(cdp,'sdk'),noQuery=x=>Array.isArray(x)&&!x.some(y=>/^(?:api_?key|token|access_token)$/i.test(y.name||''));
    if(!header||!Array.isArray(header.tokens)||!noQuery(header.queryParameters)||!cdp||!response||!noQuery(cdp.queryParameters)||!frame||frame!==cdp.frameId)continue;
    const at=cdp.wallTime*1000+(response.timestamp-cdp.timestamp)*1000;
    if(!(revoked<=cdp.wallTime*1000&&cdp.wallTime*1000<=at&&at<=action.completedAt&&action.completedAt<=later.start))continue;
    if(legacySyncPlay){
     const [first,second]=accountSwitch.map(uid);
     const device=action.preRevocationControl.deviceIdSha256;
     if(first!==uid(bootstrap.userId)||first!==uid(action.userId)||second!==uid(later.userId)||first===second||browser.body!==null||
        !/^[a-f0-9]{64}$/.test(device)||header.emptyTokenDeviceIdSha256!==device||cdp.emptyTokenDeviceIdSha256!==device||
        header.tokens.length!==0||cdp.tokens!==undefined||
        header.queryParameters.length!==0||cdp.queryParameters.length!==0||
        !['url','frameId','loaderId'].every(key=>cdp[key]===response[key])||!sourceDocument(cdp,frame,cdp.loaderId))continue;
     const callers=new Set();let stack=resolved(cdp).stack;
     while(stack){for(const item of stack.callFrames)if(scripts.get(item.scriptId)?.kind==='main')callers.add(`${item.functionName}:${item.lineNumber}:${item.columnNumber}`);stack=stack.parent;}
     if(!callers.has('queryFn:1:388996')||!callers.has('s.logout:1:230088'))continue;
    }
    const switched=accountSwitchMatches(accountSwitch,bootstrap,action,later,header,cdp,revokes)&&sourceDocument(cdp,frame,cdp.loaderId);
    const sentinel=header.tokens.length===1&&header.tokens[0].header==='authorization'&&literalNullEvidence({tokenHashes:header.tokens.map(x=>x.sha256),issuedTokenHashes:actions.map(x=>x.tokenSha256),sdkHeaderSource:!!frame,logoutAncestor:logoutAncestor(cdp),pre200:true,post401:true,sameIdentity:uid(later.userId)===uid(action.userId)||switched,afterRevoke:true,insideCompletedLogout:true,laterActorRecovery:true}),refresh=!sentinel&&asyncRefresh(browser,header,cdp,action,later);if(header.tokens.length&&!sentinel&&!refresh)continue;
    const detail=legacySyncPlay?'400 (Bad Request)':'401 (Unauthorized)';
    const bad=one((raw.badResponses||[]).map((x,index)=>({...x,index})),x=>x.status===status&&x.url===cdp.url&&Math.abs(x.at-at)<100),consoleRow=one((raw.console||[]).map((x,index)=>({...x,index})),x=>x.type==='error'&&x.url===cdp.url&&x.text==='Failed to load resource: the server responded with a status of '+detail&&Math.abs(x.at-at)<100);
    if(bad&&consoleRow)result.logout.push({httpIndex:bad.index,consoleIndex:consoleRow.index,requestId:cdp.requestId,kind:legacySyncPlay?'native-anonymous-syncplay':refresh?'native-async-system-info-refresh':sentinel?'literal-null-sentinel':'anonymous-post-logout'});
   }
  }
 }catch{return {startup:[],logout:[]};}return result;
}
module.exports={classify,uniqueNearest,logoutControlMatches,pairFailedSockets,literalNullEvidence,accountSwitchMatches};
