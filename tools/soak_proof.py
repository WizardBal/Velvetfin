"""Check retained elapsed-time samples rather than trusting a soak total."""
from datetime import datetime
import math


def finite(value):
    return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)


def soak_gaps(session):
    errors=[]
    try:
        samples=session.get('samples')
        if not isinstance(samples,list) or len(samples)<49:return ['Soak needs baseline, at least47 real hide/show samples, and a final sample']
        first,last=samples[0],samples[-1]
        baseline_elapsed=first['elapsedMs']
        previous=-1;previous_at=None;cycles=0
        for index,row in enumerate(samples):
            elapsed=row['elapsedMs'];at=datetime.fromisoformat(row['at'].replace('Z','+00:00'))
            if not finite(elapsed) or elapsed<=previous:errors.append('Soak sample elapsed times are not strictly increasing')
            if previous_at and at<=previous_at:errors.append('Soak sample wall clocks are not strictly increasing')
            previous=elapsed;previous_at=at
            state=row['state']
            if state.get('roots')!=1 or state.get('heroes')!=1 or state.get('hidden') is not False or state.get('unhandled')!=[]:errors.append('Soak sample home/console state failed')
            if not any(not socket.get('closedAt') and socket.get('receivedFrames',0)>0 for socket in row['sockets']):errors.append('Soak sample lacks a live authenticated native socket')
            for number in [row['memory']['usedSize'],row['dom']['nodes'],row['dom']['jsEventListeners'],*[row['metric']['counts'][key] for key in ['timeouts','intervals','observers']]]:
                if not finite(number) or number<0:errors.append('Soak sample has invalid resource counters')
            if row.get('realTabHideObserved') is True and row.get('realTabShowObserved') is True:
                cycles+=1
                if elapsed-baseline_elapsed<cycles*600000:errors.append('Hide/show observations precede their actual ten-minute schedule')
        duration=(datetime.fromisoformat(last['at'].replace('Z','+00:00'))-datetime.fromisoformat(first['at'].replace('Z','+00:00'))).total_seconds()
        measured=(last['elapsedMs']-first['elapsedMs'])/1000
        if duration<28800 or measured<28800:errors.append('Retained sample clocks do not span eight actual hours')
        if abs(duration-measured)>30:errors.append('Monotonic and wall-clock soak durations disagree')
        if cycles<47 or session.get('hideShowCycles')!=cycles:errors.append('Retained real hide/show sample count differs or is below47')
        if last.get('heroAdvancingAtEnd') is not True or session.get('heroAdvancingAtEnd') is not True or session.get('advances',0)<=0:errors.append('Final actual sample does not prove Featured advancement')
        claimed=session.get('durationSeconds')
        if not finite(claimed) or claimed<28800 or claimed<measured or claimed-measured>60:errors.append('Claimed soak duration differs from actual retained samples')
        baseline_heap=first['memory']['usedSize']
        final_heap=last['memory']['usedSize']
        if finite(baseline_heap) and finite(final_heap):
            if baseline_heap<=0:errors.append('Soak requires a positive baseline heap sample')
            elif abs(final_heap-baseline_heap)*10>baseline_heap:errors.append('Final soak heap differs from its baseline by more than 10%')
        for key,row in [('before',first),('after',last)]:
            counters={'heapBytes':row['memory']['usedSize'],'domNodes':row['dom']['nodes'],'listeners':row['dom']['jsEventListeners'],'timers':row['metric']['counts']['timeouts']+row['metric']['counts']['intervals'],'observers':row['metric']['counts']['observers']}
            if session.get(key)!=counters:errors.append('Soak '+key+' counters differ from actual retained sample')
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):errors.append('Malformed retained soak samples')
    return list(dict.fromkeys(errors))
