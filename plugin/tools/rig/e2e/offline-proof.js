/* Intentional offline transport failures only; ordinary native errors stay errors. */
'use strict';
const number=value=>typeof value==='number'&&Number.isFinite(value);
const disconnected='net::ERR_INTERNET_DISCONNECTED';
const isHomeReads=value=>{const u=new URL(value);return !u.search&&!u.hash&&!u.username&&!u.password&&['/Velvetfin/HomeReads','/jellyfin/Velvetfin/HomeReads'].includes(u.pathname);};
function socketUrl(value){const url=new URL(value);for(const key of [...url.searchParams.keys()])if(/^(api_?key|token|access_token)$/i.test(key))url.searchParams.set(key,'REDACTED');return url.href;}
function matches(record,entry){
 try{
  if(record.name!=='offline-twenty-seconds'||entry.type!=='error'||!number(entry.at))return false;
  const w=record.observations?.offlineWindow;if(!w||!number(w.start)||!number(w.end)||w.end-w.start<20000||entry.at<w.start||entry.at>w.end||w.offlineNavigator!==true||w.onlineNavigator!==true||w.cacheMode!=='no-store')return false;
  const target=new URL(w.url);if(!['http:','https:'].includes(target.protocol)||!['127.0.0.1','localhost','[::1]'].includes(target.hostname))return false;
  if(w.onlineBefore?.url!==w.url||w.onlineBefore.failed!==false||w.onlineBefore.status!==200||w.probe?.url!==w.url||w.probe.failed!==true||w.restored?.url!==w.url||w.restored.failed!==false||w.restored.status!==200||w.restoredStatus!==200)return false;
  const failed=record.failedRequests||[],requests=record.requests||[];
  const actualFailure=(url,at)=>failed.some(q=>q.url===url&&q.error===disconnected&&number(q.at)&&q.at>=w.start&&q.at<=w.end&&Math.abs(q.at-at)<=1500);
  if(!failed.some(q=>q.url===w.url&&q.error===disconnected&&number(q.at)&&q.at>=w.start&&q.at<=w.end))return false;
  if(!requests.some(q=>q.url===w.url&&q.method==='GET'&&q.status===200&&number(q.at)&&q.at<w.start)||!requests.some(q=>q.url===w.url&&q.method==='GET'&&q.status===200&&number(q.at)&&q.at>=w.end))return false;
  if(entry.text==='Failed to load resource: '+disconnected){
   return new URL(entry.url).origin===target.origin&&actualFailure(entry.url,entry.at)&&requests.some(q=>q.url===entry.url&&(q.method==='GET'||(q.method==='POST'&&isHomeReads(entry.url)))&&number(q.at)&&q.at<=entry.at);
  }
  const match=/^WebSocket connection to '([^']+)' failed: Error in connection establishment: net::ERR_INTERNET_DISCONNECTED$/.exec(entry.text||'');
  if(!match)return false;const socket=new URL(match[1]);
  if(socket.protocol!==(target.protocol==='https:'?'wss:':'ws:')||socket.host!==target.host||!socket.pathname.endsWith('/socket'))return false;
  return(record.sockets||[]).some(q=>socketUrl(q.url)===socketUrl(socket.href)&&number(q.createdAt)&&q.createdAt>=w.start&&q.createdAt<=w.end&&q.createdAt<=entry.at+1500&&q.errors?.some(error=>String(error).includes(disconnected)));
 }catch{return false;}
}
module.exports={matches};
