'use strict';
const crypto=require('node:crypto');
const corpus=require('./server-string-corpus');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
/* Correlates retained observations; this helper does not execute HTTP or DOM. */
function deliveryMatches(record,delivery,response){
 const mutation=delivery.mutation,selected=record.precondition?.selectedId;
 const field=Object.hasOwn(corpus.registry,record.family)?corpus.registry[record.family]:null;
 if(!Number.isInteger(mutation?.targetIndex))return false;
 const target=field?.targets[mutation.targetIndex];
 if(!target||!Number.isInteger(record.valueIndex)||record.valueIndex<0||record.valueIndex>=corpus.values.length)return false;
 const shape=target.valueShape||field.valueShape,value=shape==='string-array'?[corpus.values[record.valueIndex]]:corpus.values[record.valueIndex];
 return delivery.caseId===record.id&&delivery.status===200&&delivery.method==='GET'&&
  typeof delivery.mutationId==='string'&&!!delivery.mutationId&&
  Number.isFinite(delivery.at)&&Number.isFinite(delivery.fulfilledAt)&&delivery.fulfilledAt>=delivery.at&&
  Number.isInteger(delivery.upstreamBytes)&&delivery.upstreamBytes>0&&digest(delivery.upstreamSha256)&&
  Number.isInteger(delivery.mutatedBytes)&&delivery.mutatedBytes>0&&digest(delivery.mutatedSha256)&&
  mutation?.field===record.family&&mutation.valueIndex===record.valueIndex&&mutation.endpoint===target.endpoint&&mutation.valueShape===shape&&mutation.allRegisteredTargets===false&&
  mutation.selectedIds?.length===1&&mutation.selectedIds[0]===selected&&
  Number.isInteger(mutation.changedCount)&&mutation.changedCount>0&&mutation.changedCount===mutation.changedPaths?.length&&
  mutation.changedPaths.every(change=>change&&Array.isArray(change.path)&&change.path.length===target.path.length&&target.path.every((segment,index)=>segment==='*'?Number.isInteger(change.path[index])&&change.path[index]>=0:segment===change.path[index])&&Array.isArray(change.identityTrail)&&change.identityTrail.includes(selected)&&JSON.stringify(change.before)!==JSON.stringify(change.after)&&JSON.stringify(change.after)===JSON.stringify(value))&&
  mutation.outputSha256===delivery.mutatedSha256&&mutation.inputSha256!==mutation.outputSha256&&
  response.caseId===record.id&&response.mutationId===delivery.mutationId&&response.url===delivery.url&&
  response.method===delivery.method&&response.status===200&&!response.bodyError&&
  Number.isFinite(response.at)&&response.at>=delivery.at&&response.at<=delivery.fulfilledAt+20000&&
  response.nativeBody?.readBy==='direct native CDP Network.getResponseBody; no HTTP refetch'&&response.nativeBody.noRefetch===true&&response.nativeBody.durableMessages===true&&response.nativeBody.complete===true&&typeof response.nativeBody.requestId==='string'&&!!response.nativeBody.requestId&&response.nativeBody.loaderId&&response.nativeBody.loaderId===response.nativeBody.requestLoaderId&&
  response.nativeHeaders?.['x-velvetfin-b5-case']===record.id&&response.nativeHeaders?.['x-velvetfin-b5-mutation']===delivery.mutationId&&response.nativeHeaders?.['x-velvetfin-b5-body-sha256']===delivery.mutatedSha256&&
  response.digestHeader===delivery.mutatedSha256&&response.sha256===delivery.mutatedSha256&&response.bytes===delivery.mutatedBytes;
}
function mutationHeaders(headers,recordId,mutationId,bytes){
 const result={...Object.fromEntries(Object.entries(headers).map(([key,value])=>[key.toLowerCase(),value])),'cache-control':'no-store','content-type':'application/json; charset=utf-8','content-length':String(bytes.length),'x-velvetfin-b5-case':recordId,'x-velvetfin-b5-mutation':mutationId,'x-velvetfin-b5-body-sha256':sha(bytes)};
 for(const key of Object.keys(result))if(['content-encoding','transfer-encoding','etag','last-modified','content-length'].includes(key.toLowerCase()))delete result[key];
 result['content-length']=String(bytes.length);return result;
}
module.exports={deliveryMatches,mutationHeaders};
