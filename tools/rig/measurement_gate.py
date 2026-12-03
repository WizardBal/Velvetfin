"""Nonce-bound local timing coordination; never delivery or screenshot approval."""
from datetime import datetime,timedelta,timezone
import hashlib,json,math,secrets,time
from pathlib import Path


def gate_options(folder:Path,workspace:Path,timeout):
    base=(workspace/'.test-results').resolve();folder=Path(folder).resolve()
    if folder==base or not folder.is_relative_to(base):raise ValueError('Measurement gate must be a confined subfolder of workspace .test-results')
    if not isinstance(timeout,(int,float)) or isinstance(timeout,bool) or not math.isfinite(timeout) or not 0<timeout<=86400:raise ValueError('Measurement coordination timeout must be finite and at most86400seconds')
    return folder


def wait_for_measurement(folder:Path,workspace:Path,data:Path,summary:dict,process,timeout=3600,clock=time.monotonic,pause=time.sleep):
    folder=gate_options(folder,workspace,timeout)
    if summary.get('libraryScan')!='complete':raise ValueError('Measurement gate cannot be ready before actual setup completes')
    nonce=secrets.token_hex(24);owned=folder/nonce;owned.mkdir(parents=True,exist_ok=False)
    ready_path=owned/'ready.json';release_path=owned/'release.json';started=clock()
    ready={'purpose':'exclusive local performance timing only; never release approval','nonce':nonce,'serverPid':process.pid,'runDirectory':str(data),'identity':summary['identity'],'setupComplete':True,'createdAt':datetime.now(timezone.utc).isoformat(),'deadlineAt':(datetime.now(timezone.utc)+timedelta(seconds=timeout)).isoformat(),'releasePath':str(release_path),'requiredAction':'start-measurement'}
    encoded=(json.dumps(ready,indent=2)+'\n').encode('utf-8');ready_path.write_bytes(encoded)
    print(json.dumps({'measurementGateReady':str(ready_path),'releasePath':str(release_path),'nonce':nonce,'serverPid':process.pid}),flush=True)
    rejected=[]
    while clock()-started<timeout:
        if process.poll() is not None:raise RuntimeError('Owned Jellyfin exited while waiting for its measurement window')
        if release_path.is_file():
            raw=release_path.read_bytes()
            try:
                release=json.loads(raw)
                if release.get('nonce')==nonce and release.get('serverPid')==process.pid and release.get('action')=='start-measurement':
                    if clock()-started>=timeout:break
                    proof={'purpose':ready['purpose'],'passed':True,'nonce':nonce,'serverPid':process.pid,'waitedSeconds':clock()-started,'ready':ready,'matchingHostSignal':release,'readySha256':hashlib.sha256(encoded).hexdigest(),'hostSignalSha256':hashlib.sha256(raw).hexdigest(),'rejectedSignals':rejected}
                    (data/'measurement-ready.json').write_bytes(encoded);(data/'measurement-host-signal.json').write_bytes(raw)
                    (data/'measurement-gate.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8',newline='\n')
                    return proof
                reason='Signal nonce, owned server PID or timing-only action does not match'
            except (ValueError,TypeError,AttributeError):reason='Signal JSON is incomplete or invalid'
            fingerprint=hashlib.sha256(raw).hexdigest()
            if not any(row['sha256']==fingerprint for row in rejected):rejected.append({'sha256':fingerprint,'reason':reason})
        pause(min(.25,max(.001,timeout-(clock()-started))))
    raise TimeoutError('Exclusive measurement coordination deadline expired; no sampler or browser measurement started')
