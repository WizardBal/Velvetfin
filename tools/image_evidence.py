"""Original native image bytes, readable same-item fallback and recovery proof."""
import base64,hashlib,math,re
from urllib.parse import urlsplit

READ_BY='direct native CDP Network.getResponseBody; no HTTP refetch'
def finite(value):return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
def errors(record):
    issues=[]
    def need(condition,message):
        if not condition:issues.append(message)
    try:
        observer=record['nativeBodyObserver'];need(observer.get('readBy')==READ_BY and observer.get('durableMessages') is True,'Image reader lacks original no-refetch native capture')
        faults=record['faults'];need(len(faults)==record['target']['hits'] and all(fault.get('requestDestination')=='image' for fault in faults),'Image fault ledger contains an extra non-image/refetch request or mismatched hit denominator')
        proofs=record['imageFallbackProofs'];need(isinstance(proofs,list) and bool(proofs),'Actual same-item image fallback proof missing')
        for proof in proofs:
            fault=proof['fault'];response=proof['response'];failure=proof['failure'];baseline=proof['baseline'];server=proof['server'];native=response['nativeBody'];after=failure['after'];data=base64.b64decode(response['base64'],validate=True)
            need(fault in faults and response in record['consumerResponses'] and fault.get('injected') is True and not fault.get('error'),'Image fallback is not joined to actual proxy and browser ledgers')
            need(response.get('method')==fault.get('method')=='GET' and response['status']==fault['status'] and response.get('type')=='Image' and urlsplit(response['url']).path+('?' + urlsplit(response['url']).query if urlsplit(response['url']).query else '')==fault['path'],'Image original response route/status differs from actual fault')
            need(type(response['bytes']) is int and response['bytes']==len(data)==fault['responseBytes'] and response['sha256']==hashlib.sha256(data).hexdigest()==fault['responseSha256']==fault.get('proxyWrittenSha256') and fault.get('responseFinished') is True and fault.get('proxyWrittenBytes')==len(data),'Original native image bytes differ from actual completed proxy bytes')
            need(response.get('faultId')==str(fault['ruleId']) and response['headers'].get('x-velvetfin-test-fault')==str(fault['ruleId']) and response['headers'].get('x-velvetfin-test-body-sha256')==fault.get('bodyDigestHeader'),'Actual native image fault marker/digest missing')
            need(native.get('readBy')==READ_BY and native.get('noRefetch') is True and native.get('durableMessages') is True and native.get('complete') is True and not response.get('bodyError'),'Native image original body was unavailable or read through a fallback-capable API')
            need(isinstance(native.get('requestId'),str) and native['requestId']==response['requestId'] and isinstance(native.get('loaderId'),str) and bool(native['loaderId']) and native['loaderId']==native.get('requestLoaderId')==response['loaderId'],'Image native request/loader identity missing or changed')
            requests=[request for request in record['target']['consumerRequests'] if request.get('nativeRequestId')==native['requestId'] and request.get('nativeLoaderId')==native['loaderId'] and request.get('url')==response['url'] and request.get('method')=='GET']
            need(len(requests)==1,'Original image bytes do not uniquely join the actual native Image request')
            need(failure.get('trusted') is True and failure['url']==baseline['url']==response['url'] and baseline['itemId']==failure['itemId']==server['Id']==after['itemId']==after['actionId'] and baseline['width']>0 and baseline['height']>0,'Same real decoded baseline item/image/action identity missing')
            need(after.get('visible') is True and after.get('ownerVisible') is True and after.get('connected') is True and after.get('text')==server['Name'] and finite(after.get('effectiveOpacity')) and after['effectiveOpacity']>0 and after.get('textBox',{}).get('width',0)>0 and after.get('textBox',{}).get('height',0)>0,'Same-item readable text/action fallback is missing')
            need(any(image.get('url')==baseline['url'] and image.get('itemId')==server['Id'] and image.get('width',0)>0 and image.get('height',0)>0 for image in record['recovered']['sameItemImages']),'The exact original item/image did not decode after recovery')
            if record['variant']==2:
                decode=failure['decode'];upstream=fault['upstreamImage'];need(fault.get('imageMutationApplied') is True and upstream['status']==200 and upstream['bytes']>0 and upstream['sha256']!=fault['responseSha256'] and decode.get('finished') is True and decode.get('decoded') is False and decode.get('name')=='EncodingError','Malformed image did not corrupt a genuine healthy upstream image or trigger actual native decoding failure')
    except (KeyError,ValueError,TypeError,AttributeError,OverflowError) as error:issues.append('Incomplete original native image evidence: '+str(error))
    return issues
