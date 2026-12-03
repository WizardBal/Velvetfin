"""Measure the owned Jellyfin process, parallel requests and index middleware.

Windows counters use GetProcessTimes and K32GetProcessMemoryInfo directly. No
unavailable counter becomes zero, and no other process or settings tree is used.
"""
from __future__ import annotations
import ctypes
from ctypes import wintypes
from datetime import datetime,timezone
import hashlib,json,math,os
from pathlib import Path
import statistics,threading,time
import concurrent.futures,gzip,urllib.request,urllib.error

CPU_IDS={'empty':'VF-0420','small':'VF-0421','medium':'VF-0422','large':'VF-0423'}

class _Memory(ctypes.Structure):
    _fields_=[('cb',wintypes.DWORD),('PageFaultCount',wintypes.DWORD)]+[(name,ctypes.c_size_t) for name in ['PeakWorkingSetSize','WorkingSetSize','QuotaPeakPagedPoolUsage','QuotaPagedPoolUsage','QuotaPeakNonPagedPoolUsage','QuotaNonPagedPoolUsage','PagefileUsage','PeakPagefileUsage','PrivateUsage']]

def _ticks(value):return value.dwLowDateTime+(value.dwHighDateTime<<32)

class ProcessSampler:
    """Own one Popen handle and retain real cumulative CPU/memory samples."""
    def __init__(self,process,data:Path,interval=.1):
        if os.name!='nt':raise RuntimeError('This process-metric lane requires the Windows test host')
        self.process=process;self.path=Path(data)/'server-process-samples.jsonl';self.interval=interval;self.samples=[];self.errors=[];self._stop=threading.Event();self._thread=None;self._creation=None;self._closed=False
        self.kernel=ctypes.WinDLL('kernel32',use_last_error=True)
        self.kernel.OpenProcess.argtypes=[wintypes.DWORD,wintypes.BOOL,wintypes.DWORD];self.kernel.OpenProcess.restype=wintypes.HANDLE
        self.kernel.CloseHandle.argtypes=[wintypes.HANDLE];self.kernel.CloseHandle.restype=wintypes.BOOL
        self.kernel.GetProcessTimes.argtypes=[wintypes.HANDLE,*([ctypes.POINTER(wintypes.FILETIME)]*4)];self.kernel.GetProcessTimes.restype=wintypes.BOOL
        self.kernel.K32GetProcessMemoryInfo.argtypes=[wintypes.HANDLE,ctypes.POINTER(_Memory),wintypes.DWORD];self.kernel.K32GetProcessMemoryInfo.restype=wintypes.BOOL
        if process.poll() is not None:raise RuntimeError('Owned server exited before CPU sampling')
        self.handle=self.kernel.OpenProcess(0x1000,False,process.pid)
        if not self.handle:raise ctypes.WinError(ctypes.get_last_error())
        self._file=self.path.open('w',encoding='utf-8',newline='\n')
    def _take(self):
        if self.process.poll() is not None:raise RuntimeError('Owned server exited during CPU sampling')
        creation,exit_time,kernel,user=(wintypes.FILETIME() for _ in range(4));memory=_Memory();memory.cb=ctypes.sizeof(memory)
        if not self.kernel.GetProcessTimes(self.handle,ctypes.byref(creation),ctypes.byref(exit_time),ctypes.byref(kernel),ctypes.byref(user)):raise ctypes.WinError(ctypes.get_last_error())
        if not self.kernel.K32GetProcessMemoryInfo(self.handle,ctypes.byref(memory),ctypes.sizeof(memory)):raise ctypes.WinError(ctypes.get_last_error())
        stamp=_ticks(creation)
        if self._creation is not None and self._creation!=stamp:raise RuntimeError('Server process identity changed during sampling')
        self._creation=stamp
        row={'at':datetime.now(timezone.utc).isoformat(),'epochMs':time.time_ns()/1000000,'monotonicSeconds':time.monotonic(),'pid':self.process.pid,'creationFileTime':str(stamp),'kernelCpuMs':_ticks(kernel)/10000,'userCpuMs':_ticks(user)/10000,'cpuMs':(_ticks(kernel)+_ticks(user))/10000,'workingSetBytes':memory.WorkingSetSize,'privateBytes':memory.PrivateUsage,'peakWorkingSetBytes':memory.PeakWorkingSetSize}
        self.samples.append(row);self._file.write(json.dumps(row)+'\n');self._file.flush();return row
    def start(self):
        if self._thread:raise RuntimeError('Sampler has already started')
        self._take()
        def sample():
            while not self._stop.wait(self.interval):
                try:self._take()
                except Exception as error:self.errors.append(str(error));self._stop.set()
        self._thread=threading.Thread(target=sample,name='velvetfin-owned-server-counters',daemon=True);self._thread.start()
    def stop(self):
        if self._closed:return
        self._stop.set()
        if self._thread:self._thread.join(timeout=5)
        try:
            if self._thread and self._thread.is_alive():self.errors.append('Native sampler did not stop')
            elif self.process.poll() is None:self._take()
            else:self.errors.append('Owned process exited before final counter sample')
        finally:self._file.close();self.kernel.CloseHandle(self.handle);self._closed=True

def summarize(samples,start_ms,end_ms):
    if end_ms<=start_ms:raise ValueError('Cold-home interval is empty or reversed')
    before=[row for row in samples if row['epochMs']<=start_ms];after=[row for row in samples if row['epochMs']>=end_ms]
    if not before or not after:raise ValueError('Native process samples do not bracket the actual browser operation')
    first,last=before[-1],after[0];selected=[row for row in samples if first['epochMs']<=row['epochMs']<=last['epochMs']]
    if len(selected)<2:raise ValueError('Cold-home resource interval has fewer than two native samples')
    if len({(row['pid'],row['creationFileTime']) for row in selected})!=1:raise ValueError('Resource interval mixes different processes')
    for earlier,later in zip(selected,selected[1:]):
        if later['epochMs']<=earlier['epochMs'] or later['monotonicSeconds']<=earlier['monotonicSeconds'] or later['cpuMs']<earlier['cpuMs']:raise ValueError('Native process counters are not monotonic')
    numbers=[row[key] for row in selected for key in ['cpuMs','workingSetBytes','privateBytes','peakWorkingSetBytes']]
    if any(not isinstance(value,(int,float)) or isinstance(value,bool) or not math.isfinite(value) or value<0 for value in numbers):raise ValueError('Native process counter is unavailable or invalid')
    elapsed=(last['monotonicSeconds']-first['monotonicSeconds'])*1000;cpu=last['cpuMs']-first['cpuMs']
    return {'operationStartEpochMs':start_ms,'operationEndEpochMs':end_ms,'sampledIntervalMs':elapsed,'sampleCount':len(selected),'cpuMs':cpu,'averageCpuPercentOfOneCore':100*cpu/elapsed,'maxWorkingSetBytes':max(row['workingSetBytes'] for row in selected),'maxPrivateBytes':max(row['privateBytes'] for row in selected),'processLifetimePeakWorkingSetBytes':max(row['peakWorkingSetBytes'] for row in selected),'first':first,'last':last,'samplingNote':'Cumulative native counters bracket the browser interval; sample boundaries are retained, not interpolated.'}

def _json(api,method,route,body=None):
    status,payload,_=api.call(method,route,body,timeout=30)
    if status not in (200,201,204):raise RuntimeError(method+' '+route+' returned '+str(status))
    return json.loads(payload) if payload else None

def _index(api,count=100):
    from recovery import has_injection
    samples=[]
    for _ in range(count):
        started=time.perf_counter();status,body,_=api.call('GET','/web/index.html');elapsed=(time.perf_counter()-started)*1000
        if status!=200:raise RuntimeError('Index request returned '+str(status))
        samples.append({'elapsedMs':elapsed,'status':status,'bytes':len(body),'injected':has_injection(body),'bodySha256':hashlib.sha256(body).hexdigest()})
    timings=sorted(row['elapsedMs'] for row in samples)
    return {'samples':samples,'medianMs':statistics.median(timings),'p95Ms':timings[math.ceil(.95*len(timings))-1]}

def _parallel_requests(api):
    """Exercise 50 independently authenticated users and 50 asset clients."""
    users=[];tokens=[]
    def request(route,headers):
        started=time.perf_counter()
        try:
            with urllib.request.urlopen(urllib.request.Request(api.base+route,headers=headers),timeout=30) as response:
                status,body,received=response.status,response.read(),dict(response.headers.items())
        except urllib.error.HTTPError as error:status,body,received=error.code,error.read(),dict(error.headers.items())
        return status,body,{key.lower():value for key,value in received.items()},(time.perf_counter()-started)*1000
    def wave(fn):
        barrier=threading.Barrier(50,timeout=30)
        def run(index):barrier.wait();return fn(index)
        with concurrent.futures.ThreadPoolExecutor(max_workers=50) as pool:return list(pool.map(run,range(50)))
    try:
        for index in range(50):
            name='vf-perf-client-'+str(index);password='vf-performance-pass-1'
            user=_json(api,'POST','/Users/New',{'Name':name,'Password':password});users.append(user['Id'])
            auth=_json(api,'POST','/Users/AuthenticateByName',{'Username':name,'Pw':password});tokens.append(auth['AccessToken'])
        def settings(index):
            auth='MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="perf-'+str(index)+'", Version="1.0", Token="'+tokens[index]+'"'
            status,body,headers,elapsed=request('/Velvetfin/Settings',{'Authorization':auth,'Accept':'application/json'})
            try:valid=isinstance(json.loads(body),dict)
            except (ValueError,UnicodeDecodeError):valid=False
            return {'userId':users[index],'status':status,'validJsonObject':valid,'bodySha256':hashlib.sha256(body).hexdigest(),'elapsedMs':elapsed}
        settings_rows=wave(settings)
        def asset(index):
            status,body,headers,elapsed=request('/web/velvetfin/boot.js',{'Accept-Encoding':'gzip'})
            try:decoded=gzip.decompress(body);valid=bool(decoded)
            except (OSError,EOFError):decoded=b'';valid=False
            etag=headers.get('etag','')
            conditional,conditional_body,_,conditional_ms=request('/web/velvetfin/boot.js',{'Accept-Encoding':'gzip','If-None-Match':etag}) if etag else (0,b'',{},0)
            return {'status':status,'encoding':headers.get('content-encoding'),'etag':etag,'gzipValid':valid,'decodedSha256':hashlib.sha256(decoded).hexdigest(),'conditionalStatus':conditional,'conditionalBytes':len(conditional_body),'elapsedMs':elapsed,'conditionalElapsedMs':conditional_ms}
        assets=wave(asset)
        return {'settings':settings_rows,'assets':assets}
    finally:
        for user in users:_json(api,'DELETE','/Users/'+user)

# proves: VF-0420, VF-0421, VF-0422, VF-0423, VF-0424
def execute(data:Path,api,summary,sampler:ProcessSampler,restart_mode):
    """Run after the owned browser exits and switch server modes for the index comparison."""
    result={'schema_version':2,'passed':False,'behaviours':[],'checks':[],'requests':[],'failures':[]};path=data/'server-performance-receipt.json'
    def check(kind,name,passed,actual,behaviours=()):
        result['checks'].append({'kind':kind,'name':name,'passed':bool(passed),'actual':bool(passed),'expected':True,'observations':actual,'behaviours':list(behaviours)})
        if passed:result['behaviours'].extend(behaviours)
        else:result['failures'].append(name)
    try:
        if sampler.errors:raise RuntimeError(str(sampler.errors))
        cold=json.loads((data/'journeys/server-home-receipt.json').read_text(encoding='utf-8'))
        if cold.get('passed') is not True:raise RuntimeError('Actual cold-home browser proof failed')
        metrics=summarize(sampler.samples,cold['startEpochMs'],cold['endEpochMs']);result['coldHome']={'browser':cold,'resources':metrics}
        tier=summary['tier']['tier'];check('state','native server CPU/memory during actual '+tier+' cold home',metrics['maxWorkingSetBytes']>0 and metrics['maxPrivateBytes']>0 and metrics['sampleCount']>=2,metrics,[CPU_IDS[tier]])
        parallel=_parallel_requests(api);result['parallel']=parallel
        assets=parallel['assets'];settings=parallel['settings']
        check('requests','50 parallel compressed assets and conditional requests',len(assets)==50 and all(row['status']==200 and row['encoding']=='gzip' and row['gzipValid'] and row['etag'] and row['conditionalStatus']==304 and row['conditionalBytes']==0 for row in assets) and len({row['decodedSha256'] for row in assets})==1,assets)
        check('requests','settings endpoint for 50 parallel distinct users',len(settings)==50 and len({row['userId'] for row in settings})==50 and all(row['status']==200 and row['validJsonObject'] for row in settings),settings)
        enabled=_index(api);check('requests','all production index responses inject the owned plugin',all(row['injected'] for row in enabled['samples']),enabled)
        restart_mode('stock')
        try:disabled=_index(api);check('requests','stock index responses contain no Velvetfin injection',all(not row['injected'] for row in disabled['samples']),disabled)
        finally:restart_mode('plugin')
        restored=_index(api);check('requests','restored exact plugin injects every index response',all(row['injected'] for row in restored['samples']),restored)
        delta={'withPlugin':enabled,'withoutPlugin':disabled,'restoredPlugin':restored,'medianAddedMs':max(enabled['medianMs'],restored['medianMs'])-disabled['medianMs'],'p95AddedMs':max(enabled['p95Ms'],restored['p95Ms'])-disabled['p95Ms']};result['index']=delta
        check('requests','real index middleware adds at most five milliseconds',delta['medianAddedMs']<=5 and delta['p95AddedMs']<=5,{'medianAddedMs':delta['medianAddedMs'],'p95AddedMs':delta['p95AddedMs']},['VF-0424'])
        from artifact_checks import execute as check_artifacts
        artifacts=check_artifacts(data,api,summary)
        result['checks'].extend(artifacts.get('checks',[]));result['behaviours'].extend(artifacts.get('behaviours',[]));result['requests'].extend(artifacts.get('requests',[]));result['failures'].extend(artifacts.get('failures',[]));result['artifactChecks']=artifacts
        if artifacts.get('passed') is not True:result['failures'].append('Actual packaged-artifact integration checks failed')
        log=(data/'stdout.log').read_text(encoding='utf-8',errors='replace');loaded=any('Loaded plugin: Velvetfin ' in line and 'TestProvider' not in line for line in log.splitlines())
        check('server-log','actual Jellyfin loaded the exact test plugin',loaded,{'matchingLoaderLine':loaded})
    except Exception as error:result['failures'].append(str(error))
    result['behaviours']=sorted(set(result['behaviours']));result['passed']=bool(result['checks']) and not result['failures'] and all(row['passed'] for row in result['checks'])
    path.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n');return result
