/* Test-only capture. Never qualifies or suppresses a Native diagnostic. */
'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const LOADED=hash(fs.readFileSync(__filename)),browserPath=path.join(__dirname,'native-socket-close-browser.js'),browserLoaded=hash(fs.readFileSync(browserPath));
function source(){if(hash(fs.readFileSync(__filename))!==LOADED||hash(fs.readFileSync(browserPath))!==browserLoaded)throw Error('Close observer source changed after load');return fs.readFileSync(browserPath,'utf8');}
function sanitize(payload,executionContextId,receivedAt=Date.now()){
 const value=JSON.parse(payload),url=new URL(value.target),tokens=[];
 for(const [name,token] of url.searchParams)if(/^(?:api_?key|token|access_token)$/i.test(name))tokens.push({parameter:name.toLowerCase(),sha256:hash(Buffer.from(token))});
 const stack=String(value.stack||'').replace(/((?:https?|wss?):\/\/[^?\s)]+)\?[^\s)]*?(?=:\d+:\d+(?:\)|\s|$))/gi,'$1').replace(/((?:https?|wss?):\/\/[^?\s)]+)\?[^\s)]*/gi,'$1');
 if(!Number.isInteger(executionContextId)||!value.documentId||!Number.isInteger(value.sequence)||!Number.isFinite(value.at)||!Number.isFinite(value.timeOrigin)||!stack||!Number.isInteger(value.before)||!Number.isInteger(value.after))throw Error('Close capture context, target, stack or state missing');
 return {executionContextId,receivedAt,documentId:value.documentId,sequence:value.sequence,at:value.at,timeOrigin:value.timeOrigin,url:url.origin+url.pathname,tokens,before:value.before,after:value.after,stack};
}
module.exports={source,sanitize,loadedSha256:LOADED,browserPath,browserLoaded};
