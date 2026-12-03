"""Bounded setup waiting based only on observed native scan progress."""
from datetime import datetime,timezone
import json,math,time
from pathlib import Path


def setup_timeout(expected_files,override=None):
    value=min(43200,max(180,180+expected_files/4)) if override is None else override
    if not isinstance(value,(int,float)) or isinstance(value,bool) or not math.isfinite(value) or not 0<value<=86400:raise ValueError('Setup timeout must be finite and between zero and86400seconds')
    return value


def wait_for_scan(expected_files,read_items,read_tasks,output:Path,timeout=None,stall_seconds=180,poll_seconds=1,clock=time.monotonic,pause=time.sleep):
    if not isinstance(expected_files,int) or isinstance(expected_files,bool) or expected_files<1:raise ValueError('Expected physical media count must be a positive integer')
    overall=setup_timeout(expected_files,timeout)
    if not isinstance(stall_seconds,(int,float)) or isinstance(stall_seconds,bool) or not math.isfinite(stall_seconds) or not 0<stall_seconds<=3600:raise ValueError('Stall window must be finite and at most3600seconds')
    if not isinstance(poll_seconds,(int,float)) or isinstance(poll_seconds,bool) or not math.isfinite(poll_seconds) or not 0<poll_seconds<=60:raise ValueError('Scan polling interval must be finite and between zero and60seconds')
    started=clock();last_progress=started;high_count=-1;high_progress={};observations=[];output.parent.mkdir(parents=True,exist_ok=True)
    trace=output.with_suffix('.jsonl');status_path=output.with_name('library-scan-status.json');last_json=started-60
    def save(status):
        output.write_text(json.dumps(observations,indent=2)+'\n',encoding='utf-8',newline='\n')
        status_path.write_text(json.dumps({'status':status,'expectedFiles':expected_files,'elapsedSeconds':clock()-started,'overallTimeoutSeconds':overall,'stallWindowSeconds':stall_seconds,'secondsSinceVisibleProgress':clock()-last_progress,'observationCount':len(observations),'latest':observations[-1] if observations else None},indent=2)+'\n',encoding='utf-8',newline='\n')
    try:
        with trace.open('w',encoding='utf-8',newline='\n') as handle:
            while True:
                now=clock()
                if now-started>=overall:raise TimeoutError('Library setup reached its bounded overall deadline before expected count and Idle')
                items,tasks=read_items(),read_tasks();now=clock()
                if not isinstance(items,dict) or not isinstance(items.get('TotalRecordCount'),int) or isinstance(items['TotalRecordCount'],bool) or items['TotalRecordCount']<0:raise ValueError('Native Items total record count is missing or invalid')
                if not isinstance(tasks,list):raise ValueError('Native ScheduledTasks response is not a list')
                refresh=[task for task in tasks if isinstance(task,dict) and task.get('Key')=='RefreshLibrary']
                if not refresh:raise ValueError('Native RefreshLibrary task is absent; completion cannot be inferred')
                count=items['TotalRecordCount'];progressed=count>high_count;high_count=max(high_count,count)
                for task in refresh:
                    state=task.get('State');progress=task.get('CurrentProgressPercentage')
                    if state not in ['Idle','Running','Cancelling','Queued']:raise ValueError('Native RefreshLibrary state is unknown')
                    if progress is not None:
                        if not isinstance(progress,(int,float)) or isinstance(progress,bool) or not math.isfinite(progress) or not 0<=progress<=100:raise ValueError('Native scan percentage is invalid')
                        key=str(task.get('Id','RefreshLibrary'))+'|'+str((task.get('LastExecutionResult') or {}).get('EndTime',''))
                        if key in high_progress and progress>high_progress[key]:progressed=True
                        high_progress[key]=max(high_progress.get(key,progress),progress)
                if progressed:last_progress=now
                row={'at':datetime.now(timezone.utc).isoformat(),'elapsedSeconds':now-started,'totalRecordCount':count,'returnedItems':len(items.get('Items',[])),'refreshTasks':[{'id':task.get('Id'),'key':task.get('Key'),'state':task.get('State'),'progress':task.get('CurrentProgressPercentage'),'lastExecutionResult':task.get('LastExecutionResult')} for task in refresh],'expectedFiles':expected_files,'visibleProgress':progressed,'secondsSinceVisibleProgress':now-last_progress}
                observations.append(row);handle.write(json.dumps(row)+'\n');handle.flush()
                if now-started>=overall:raise TimeoutError('Library setup reached its bounded overall deadline before expected count and Idle')
                if count>=expected_files and all(task.get('State')=='Idle' for task in refresh):save('complete');return observations
                if now-last_progress>=stall_seconds:raise TimeoutError('Library setup stalled without a visible count or native task-progress increase')
                if now-last_json>=60:save('running');last_json=now
                pause(min(poll_seconds,max(0.001,overall-(now-started))))
    except Exception:
        save('failed');raise
