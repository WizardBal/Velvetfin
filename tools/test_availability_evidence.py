"""Synthetic negative fixtures test the validator; they are not restart evidence."""
import base64,copy,io,json,tempfile,unittest,zipfile
from pathlib import Path
from legacy_archive import LEGACY_VERSION, legacy_nested_zip_bytes
from release_evidence import ROOT
import availability_evidence as evidence

class AvailabilityEvidence(unittest.TestCase):
    def setUp(self):self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.directory=Path(self.temp.name);self.dll='a'*64
    def tearDown(self):self.temp.cleanup()
    def fixture(self):
        nonce='12345678-1234-4234-8234-123456789abc';url='http://127.0.0.1:8197/jellyfin/Items/item/Images/Logo';q={'nonce':nonce,'action':'restart'}
        def process(pid,start):return{'pid':pid,'creationFileTime':str(116444736000000000+start*10000),'startEpochMs':start}
        old=process(100,500);old.update(exited=True,exitCode=1,exitedAt=1100,observedExitedAt=1102)
        c={'nonce':nonce,'action':'restart','passed':True,'requestObservedAt':1000,'stopRequestedAt':1010,'oldProcess':old,'newProcess':process(200,1200),'healthyAt':2000,'completedAt':2100,'listenerOwnership':{'port':8197,'passed':True,'expectedPid':200,'actualPids':[200]},'dll':dict.fromkeys(['expectedSha256','beforeSha256','restoredSha256'],self.dll)}
        def body(data):return{'finished':True,'base64':base64.b64encode(data).decode(),'bytes':len(data),'sha256':evidence.sha(data),'representation':'actual browser-exposed body bytes'}
        r={'id':'response1','url':url,'method':'GET','status':503,'requestAt':1300,'at':1400,'finishedAt':1401,'headers':{'content-length':'0'},'body':body(b'')}
        v={'url':url,'method':'GET','status':200,'startedAt':2200,'at':2300,'finishedAt':2301,'headers':{'content-length':'4'},'body':body(b'logo')}
        r['requestHeaderSha256']={'authorization':'b'*64};v['requestHeaderSha256']={'authorization':'b'*64}
        r['transport']={'requestGuid':'request@'+'a'*32,'responseGuid':'response@'+'b'*32,'timing':{'startTime':1300,'responseStart':100,'responseEnd':101}}
        r['nativeBody']={'complete':True,'noRefetch':True,'durableMessages':True,'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch','requestId':'native.1','loaderId':'loader.1','requestLoaderId':'loader.1','playwrightRequestGuid':r['transport']['requestGuid'],'playwrightResponseGuid':r['transport']['responseGuid'],'responseTimestamp':1,'loadingFinishedTimestamp':1.1}
        p={'schema':'availability-faults/v1','base':'http://127.0.0.1:8197/jellyfin/','expectedDllSha256':self.dll,'controlRequest':q,'controlResponse':c,'response':r,'recovery':v,'recoveryAttempts':[v],'routeRecoveredAt':v['finishedAt'],'pendingAtStop':{**copy.deepcopy(r['transport']),'stopRequestedAt':c['stopRequestedAt']},'controlArtifacts':{}};self.archive(p);return p
    def archive(self,p):
        for key,value in [('request',p['controlRequest']),('response',p['controlResponse'])]:
            data=json.dumps(value).encode();relative='control-events/'+p['controlRequest']['nonce']+'-'+key+'.json';path=self.directory/relative;path.parent.mkdir(exist_ok=True);path.write_bytes(data);p['controlArtifacts'][key]={'relativePath':relative,'rawBase64':base64.b64encode(data).decode(),'sha256':evidence.sha(data)}
    def test_exact_actual_artifacts_and_body_validate_then_only_the_correlated503_matches(self):
        p=self.fixture();self.assertEqual(evidence.errors(p,self.directory,self.dll),[])
        row={'url':p['response']['url'],'method':'GET','status':503,'availabilityResponseId':'response1','at':1400};self.assertTrue(evidence.matches(p,row,self.directory,self.dll))
        for edit in [lambda r:r.update(status=401),lambda r:r.update(method='POST'),lambda r:r.update(availabilityResponseId='other'),lambda r:r.update(at=2400),lambda r:r.update(url=r['url']+'other')]:
            changed=copy.deepcopy(row);edit(changed);self.assertFalse(evidence.matches(p,changed,self.directory,self.dll))
    def test_native_process_dll_port_and_time_cannot_be_fabricated_by_positive_flags(self):
        edits=[lambda p:p['controlResponse']['oldProcess'].update(exited=False),lambda p:p['controlResponse']['newProcess'].update(startEpochMs=1201),lambda p:p['controlResponse']['listenerOwnership'].update(port=8198),lambda p:p['controlResponse']['listenerOwnership'].update(actualPids=[999]),lambda p:p['controlResponse']['dll'].update(restoredSha256='b'*64),lambda p:p['controlResponse'].update(healthyAt=True),lambda p:p['controlResponse'].update(completedAt=2400)]
        for edit in edits:
            p=self.fixture();edit(p);self.archive(p);self.assertTrue(evidence.errors(p,self.directory,self.dll))
        self.assertTrue(evidence.errors(self.fixture(),self.directory,'b'*64))
    def test_first_exact_route_recovery_and_bounded_outage_are_mandatory(self):
        edits=[lambda p:p.update(recoveryAttempts=[{**p['recovery'],'startedAt':2150,'at':2151,'finishedAt':2152},p['recovery']]),lambda p:p.update(routeRecoveredAt=2302),lambda p:p['recovery'].update(url=p['recovery']['url']+'?other'),lambda p:p['response']['transport']['timing'].update(responseStart=-1),lambda p:p['response'].update(at=2500),lambda p:p['recovery'].update(finishedAt=100000)]
        for edit in edits:
            p=self.fixture();edit(p);self.assertTrue(evidence.errors(p,self.directory,self.dll))
    def test_completed_zero_byte_body_requires_actual_zero_length_unencoded_headers(self):
        for edit in [lambda p:p['response']['headers'].clear(),lambda p:p['response']['headers'].update({'content-encoding':'gzip'}),lambda p:p['response']['body'].update(finished=False),lambda p:p['response']['body'].update(bytes=True),lambda p:p['response']['body'].update(sha256='0'*64),lambda p:p['recovery']['body'].update(base64='')]:
            p=self.fixture();edit(p);self.assertTrue(evidence.errors(p,self.directory,self.dll))
    def test_body_provenance_rejects_fallback_missing_loader_or_foreign_transport(self):
        for edit in [lambda p:p['response'].pop('nativeBody'),lambda p:p['response']['nativeBody'].update(noRefetch=False),lambda p:p['response']['nativeBody'].update(complete=False),lambda p:p['response']['nativeBody'].update(readBy='Playwright Response.body'),lambda p:p['response']['nativeBody'].update(loaderId='other'),lambda p:p['response']['nativeBody'].update(playwrightRequestGuid='other'),lambda p:p['response']['nativeBody'].update(loadingFinishedTimestamp=True)]:
            p=self.fixture();edit(p);self.assertTrue(evidence.errors(p,self.directory,self.dll))

    def test_copied_control_bytes_never_replace_same_run_retained_artifacts(self):
        p=self.fixture();(self.directory/p['controlArtifacts']['response']['relativePath']).write_text('{}');self.assertTrue(evidence.errors(p,self.directory,self.dll))
        p=self.fixture();p['controlArtifacts']['request']['relativePath']='../outside.json';self.assertTrue(evidence.errors(p,self.directory,self.dll))
    def test_sibling_base_prefix_and_generic_console_errors_remain_blocked(self):
        p=self.fixture();p['response']['url']=p['recovery']['url']='http://127.0.0.1:8197/jellyfin-other/Images/Logo';self.assertTrue(evidence.errors(p,self.directory,self.dll))
        p=self.fixture();self.assertFalse(evidence.matches(p,{'type':'error','text':'TypeError:503','url':p['response']['url'],'at':1400},self.directory,self.dll))
    def test_recovery_cannot_replace_the_original_native_authentication(self):
        p=self.fixture();p['recovery']['requestHeaderSha256']['authorization']='c'*64;self.assertTrue(evidence.errors(p,self.directory,self.dll))
        p=self.fixture();p['response']['requestHeaderSha256']['authorization']='plaintext token';self.assertTrue(evidence.errors(p,self.directory,self.dll))
    def test_pre_stop_request_requires_real_pending_transport_and_both_actual_raw_records(self):
        p=self.fixture();p['response']['requestAt']=1000;p['response']['transport']['timing'].update(startTime=1000,responseStart=400,responseEnd=401);p['pendingAtStop']['timing']=copy.deepcopy(p['response']['transport']['timing']);self.assertEqual(evidence.errors(p,self.directory,self.dll),[])
        r=p['response'];raw={'requests':[{'url':r['url'],'method':'GET','status':503,'at':r['requestAt'],'transport':copy.deepcopy(r['transport'])}],'badResponses':[{'url':r['url'],'method':'GET','status':503,'at':r['at'],'availabilityResponseId':r['id'],'transport':copy.deepcopy(r['transport'])}]};self.assertEqual(evidence.transport_errors(p,raw),[])
        raw['requests'][0]['transport']['requestGuid']='request@'+'c'*32;self.assertTrue(evidence.transport_errors(p,raw))
        p['response']['transport']['timing']['responseStart']=1;p['pendingAtStop']['timing']=copy.deepcopy(p['response']['transport']['timing']);self.assertTrue(evidence.errors(p,self.directory,self.dll))

    def upgrade_fixture(self):
        p=self.fixture();nonce=p['controlRequest']['nonce'];data=legacy_nested_zip_bytes()
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names=[name for name in archive.namelist() if name.endswith('/Jellyfin.Plugin.Velvetfin.dll')];self.assertEqual(len(names),1);baseline=evidence.sha(archive.read(names[0]))
        self.assertNotEqual(baseline,self.dll);relative='control-events/'+nonce+'-baseline.zip';(self.directory/relative).write_bytes(data)
        p['controlRequest']['action']='upgrade';c=p['controlResponse'];c['action']='upgrade';c['dll']['beforeSha256']=None;c['upgradeDll']={'baselineArchive':relative,'baselineZipSha256':evidence.sha(data),'baselineDllSha256':baseline,'stagedCandidateSha256':self.dll}
        bn='87654321-4321-4321-8321-cba987654321';request={'nonce':bn,'action':'load-baseline'};response={'nonce':bn,'action':'load-baseline','passed':True,'newProcess':{key:c['oldProcess'][key] for key in ['pid','creationFileTime','startEpochMs']},'healthyAt':700,'completedAt':800,'listenerOwnership':{'passed':True,'port':8197,'expectedPid':100,'actualPids':[100]},'dll':{'expectedSha256':self.dll,'beforeSha256':self.dll,'restoredSha256':None},'baselineInstall':{'version':LEGACY_VERSION,'zipSha256':evidence.sha(data),'installedDllSha256':baseline}}
        prior={'request':request,'response':response,'artifacts':{}}
        for key,value in [('request',request),('response',response)]:
            raw=json.dumps(value).encode();name='control-events/'+bn+'-'+key+'.json';(self.directory/name).write_bytes(raw);prior['artifacts'][key]={'relativePath':name,'rawBase64':base64.b64encode(raw).decode(),'sha256':evidence.sha(raw)}
        p['baselineControl']=prior;self.archive(p);return p

    def test_upgrade_requires_the_archived_baseline_and_staged_exact_candidate(self):
        p=self.upgrade_fixture();self.assertEqual(evidence.errors(p,self.directory,self.dll),[])
        for change in [lambda p:p['controlResponse']['upgradeDll'].update(baselineDllSha256='f'*64),lambda p:p['controlResponse']['upgradeDll'].update(stagedCandidateSha256='f'*64),lambda p:p['controlResponse']['upgradeDll'].update(baselineZipSha256='f'*64),lambda p:p['controlResponse']['upgradeDll'].update(baselineArchive='../baseline.zip'),lambda p:p['controlResponse']['dll'].update(beforeSha256=self.dll),lambda p:p['controlRequest'].update(action='restart')]:
            p=self.upgrade_fixture();change(p);self.archive(p);self.assertTrue(evidence.errors(p,self.directory,self.dll))
        p=self.upgrade_fixture();(self.directory/p['controlResponse']['upgradeDll']['baselineArchive']).write_bytes(b'other');self.assertTrue(evidence.errors(p,self.directory,self.dll))
    def test_upgrade_rejects_swapped_prior_control_process_or_baseline(self):
        for edit in [lambda p:p['baselineControl']['response']['newProcess'].update(pid=999),lambda p:p['baselineControl']['response']['newProcess'].update(creationFileTime='116444736000000001'),lambda p:p['baselineControl']['response']['baselineInstall'].update(installedDllSha256='f'*64),lambda p:p['baselineControl']['response']['baselineInstall'].update(zipSha256='f'*64),lambda p:p['baselineControl']['response'].update(completedAt=1100),lambda p:p['baselineControl']['request'].update(nonce=p['controlRequest']['nonce'])]:
            p=self.upgrade_fixture();edit(p)
            for key,value in [('request',p['baselineControl']['request']),('response',p['baselineControl']['response'])]:
                artifact=p['baselineControl']['artifacts'][key];data=json.dumps(value).encode();(self.directory/artifact['relativePath']).write_bytes(data);artifact.update(rawBase64=base64.b64encode(data).decode(),sha256=evidence.sha(data))
            self.assertTrue(evidence.errors(p,self.directory,self.dll))
    def test_upgrade_rejects_failure_after_control_completed(self):
        p=self.upgrade_fixture();p['response']['at']=2201;p['response']['finishedAt']=2202;p['response']['transport']['timing'].update(responseStart=901,responseEnd=902);p['pendingAtStop']['timing']=copy.deepcopy(p['response']['transport']['timing']);self.assertTrue(evidence.errors(p,self.directory,self.dll))

    def test_catalog_checksum_rejection_binds_the_download_and_preserved_install_to_the_native_error(self):
        origin='http://127.0.0.1:8198';version='1.2.0.42';checksum='a'*32;wrong='0'+checksum[1:]
        manifest,archive='/manifest.json','/Velvetfin-1.2.0.42.zip'
        repository={'Url':origin+manifest}
        release={'checksum':checksum,'sourceUrl':origin+archive,'repositoryUrl':origin+manifest}
        package={'name':'Velvetfin','versions':[release]}
        rejected_release={**release,'checksum':wrong,'sourceUrl':origin+'/bad-checksum'+archive,
                          'repositoryUrl':origin+'/bad-checksum'+manifest}
        state={'completed':[],'candidateExists':False,'baselineDllSha256':self.dll,'configurationSha256':'b'*64}
        prefix='[2026-11-19 14:40:00 -07:00] [ERR] [1] Emby.Server.Implementations.Updates.InstallationManager: '
        log=(prefix+f"The checksums didn't match while installing Velvetfin, expected: {wrong}, got: {checksum.upper()}\n"
             +prefix+f'Package installation failed: Velvetfin {version}\n'
             +"System.IO.InvalidDataException: The checksum of the received data doesn't match.\n").encode()
        proof={'package':{**package,'versions':[rejected_release]},'status':500,'before':state,'after':copy.deepcopy(state),
               'servedPaths':['/bad-checksum'+manifest,'/bad-checksum'+archive],'logRange':[0,len(log)]}

        def verify(record, raw=log):
            evidence._catalog_rejection(record,package,repository,version,checksum,(manifest,archive),self.dll,raw)

        verify(proof)
        for change in (lambda p:p['package']['versions'][0].update(checksum=checksum),lambda p:p.update(status=204),
                       lambda p:p['servedPaths'].reverse(),lambda p:p['after']['completed'].append({'Version':version}),
                       lambda p:p['after'].update(candidateExists=True),lambda p:p['after'].update(configurationSha256='c'*64),
                       lambda p:p['before'].update(baselineDllSha256='d'*64),lambda p:p['logRange'].__setitem__(1,len(log)+1)):
            changed=copy.deepcopy(proof);change(changed)
            with self.assertRaises(ValueError):verify(changed)
        with self.assertRaisesRegex(ValueError,'exact checksum mismatch'):
            verify(proof,log.replace(checksum.upper().encode(),b'B'*32))

if __name__=='__main__':unittest.main()
