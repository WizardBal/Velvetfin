'use strict';
const crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
async function nativeHeaders(page,token){
 const native=await page.evaluate(()=>({client:window.ApiClient?.appName?.(),version:window.ApiClient?.appVersion?.(),device:window.ApiClient?.deviceName?.(),deviceId:window.ApiClient?.deviceId?.(),base:window.ApiClient?.serverAddress?.(),userId:window.ApiClient?.getCurrentUserId?.(),serverId:window.ApiClient?.serverId?.()}));
 if(!token||!native.userId||!native.serverId||!['client','version','device','deviceId'].every(k=>typeof native[k]==='string'&&native[k]&&!/["\r\n]/.test(native[k])))throw Error('native probe identity metadata missing');
 const base=new URL(native.base);if(!['http:','https:'].includes(base.protocol)||!['127.0.0.1','localhost','[::1]'].includes(base.hostname))throw Error('native probe must remain on owned loopback');
 let decodedDeviceId;try{decodedDeviceId=decodeURIComponent(native.deviceId);}catch{throw Error('native probe device ID is malformed');}
 const headers={authorization:`MediaBrowser Client="${native.client}", Device="${native.device}", DeviceId="${native.deviceId}", Version="${native.version}", Token="${token}"`};
 return{base:base.href.replace(/\/$/,''),userId:native.userId,serverId:native.serverId,tokenSha256:sha(token),deviceIdSha256:sha(native.deviceId),decodedDeviceIdSha256:sha(decodedDeviceId),headerSha256:Object.fromEntries(Object.entries(headers).map(([k,v])=>[k,sha(v)])),headers};
}
module.exports={nativeHeaders};
