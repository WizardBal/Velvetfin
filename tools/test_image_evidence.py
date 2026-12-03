"""Synthetic negative cases; these do not declare actual image/browser execution."""
import base64,copy,hashlib,unittest
from image_evidence import errors,READ_BY

def fixture(record=None):
    r={} if record is None else record;variant=r.get('variant',2);url='http://127.0.0.1/Items/actual/Images/Logo?tag=original';data=b'controlled image transport bytes';digest=hashlib.sha256(data).hexdigest();native={'requestId':'native.1','loaderId':'loader.1','requestLoaderId':'loader.1','complete':True,'durableMessages':True,'noRefetch':True,'readBy':READ_BY}
    fault={'id':1,'ruleId':1,'method':'GET','path':'/Items/actual/Images/Logo?tag=original','status':200 if variant==2 else 401 if variant==0 else 503,'requestDestination':'image','injected':True,'responseBytes':len(data),'responseSha256':digest,'proxyWrittenSha256':digest,'responseFinished':True,'proxyWrittenBytes':len(data),'imageMutationApplied':True,'upstreamImage':{'status':200,'bytes':len(data),'sha256':'a'*64}}
    response={'requestId':'native.1','loaderId':'loader.1','nativeBody':native,'url':url,'method':'GET','status':fault['status'],'type':'Image','base64':base64.b64encode(data).decode(),'bytes':len(data),'sha256':digest,'headers':{'x-velvetfin-test-fault':'1'},'faultId':'1'}
    failure={'url':url,'trusted':True,'itemId':'actual','decode':{'finished':True,'decoded':False,'name':'EncodingError'},'after':{'visible':True,'ownerVisible':True,'connected':True,'itemId':'actual','actionId':'actual','text':'Actual item','effectiveOpacity':1,'textBox':{'width':100,'height':20}}}
    r.update(endpoint='image',variant=variant,nativeBodyObserver={'readBy':READ_BY,'durableMessages':True},faults=[fault],consumerResponses=[response],imageFallbackProofs=[{'fault':fault,'response':response,'failure':failure,'baseline':{'url':url,'itemId':'actual','width':100,'height':40},'server':{'Id':'actual','Name':'Actual item'}}])
    r.setdefault('target',{}).update(hits=1,pattern='/Images/',method='GET',consumerRequests=[{'url':url,'method':'GET','at':1,'nativeRequestId':'native.1','nativeLoaderId':'loader.1'}]);r.setdefault('requests',[]).extend(r['target']['consumerRequests']);r.setdefault('recovered',{}).update(sameItemImages=[{'url':url,'itemId':'actual','width':100,'height':40}]);return r

class ImageEvidence(unittest.TestCase):
    def test_complete_exact_original_native_image_bytes_fallback_and_recovery_validate(self):self.assertEqual(errors(fixture()),[])
    def test_native_reader_ids_fallback_api_and_proxy_refetch_are_fail_closed(self):
        for edit in [lambda r:r['imageFallbackProofs'][0]['response']['nativeBody'].update(noRefetch=False),lambda r:r['imageFallbackProofs'][0]['response']['nativeBody'].update(readBy='Playwright Response.body'),lambda r:r['imageFallbackProofs'][0]['response']['nativeBody'].update(loaderId='foreign'),lambda r:r['target']['consumerRequests'][0].update(nativeRequestId='other'),lambda r:r['faults'].append({**r['faults'][0],'requestDestination':'empty'}),lambda r:r['target'].update(hits=2)]:
            r=fixture();edit(r);self.assertTrue(errors(r))
    def test_same_item_visible_readable_action_and_exact_image_recovery_are_required(self):
        for edit in [lambda r:r['imageFallbackProofs'][0]['failure']['after'].update(actionId='other'),lambda r:r['imageFallbackProofs'][0]['failure']['after'].update(text='different'),lambda r:r['imageFallbackProofs'][0]['failure']['after'].update(visible=False),lambda r:r['recovered']['sameItemImages'].clear(),lambda r:r['imageFallbackProofs'][0]['failure']['decode'].update(decoded=True),lambda r:r['faults'][0].update(imageMutationApplied=False),lambda r:r['imageFallbackProofs'][0]['response'].update(base64=''),lambda r:r['faults'][0].update(proxyWrittenSha256='b'*64)]:
            r=fixture();edit(r);self.assertTrue(errors(r))

if __name__=='__main__':unittest.main()
