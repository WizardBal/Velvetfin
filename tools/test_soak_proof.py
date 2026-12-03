"""Adversarial retained-clock and resource evidence checks."""
from datetime import datetime,timedelta,timezone
from copy import deepcopy
import unittest
from soak_proof import soak_gaps


def measured_session():
    samples=[];start=datetime(2026,10,25,tzinfo=timezone.utc)
    for index in range(50):
        elapsed=index*600000 if index<49 else 28801000
        row={'elapsedMs':elapsed,'at':(start+timedelta(milliseconds=elapsed)).isoformat(),'memory':{'usedSize':1000000},'dom':{'nodes':20,'jsEventListeners':5},'metric':{'counts':{'timeouts':1,'intervals':1,'observers':1}},'state':{'active':str(index%3),'roots':1,'heroes':1,'hidden':False,'unhandled':[]},'sockets':[{'closedAt':None,'receivedFrames':index+1}]}
        if 0<index<49:row.update(realTabHideObserved=True,realTabShowObserved=True)
        samples.append(row)
    samples[-1]['heroAdvancingAtEnd']=True
    counters={'heapBytes':1000000,'domNodes':20,'listeners':5,'timers':2,'observers':1}
    return {'durationSeconds':28802,'forcedGC':True,'hideShowCycles':48,'heroAdvancingAtEnd':True,'advances':30,'before':dict(counters),'after':dict(counters),'samples':samples,'consoleErrors':[]}


class Proof(unittest.TestCase):
    def test_actual_clock_samples_pass(self):self.assertFalse(soak_gaps(measured_session()))

    def test_tab_intervals_are_measured_from_the_baseline_sample(self):
        session = measured_session()
        for row in session['samples']:
            row['elapsedMs'] += 45000
        self.assertEqual(soak_gaps(session), [])

        session['samples'][1]['elapsedMs'] -= 1
        self.assertIn('Hide/show observations precede their actual ten-minute schedule', soak_gaps(session))

    def test_final_heap_must_stay_within_ten_percent_of_baseline(self):
        for heap_bytes, within_limit in ((900000, True), (1100000, True),
                                        (899999, False), (1100001, False)):
            with self.subTest(heap_bytes=heap_bytes):
                session = measured_session()
                session['samples'][-1]['memory']['usedSize'] = heap_bytes
                session['after']['heapBytes'] = heap_bytes
                gaps = soak_gaps(session)
                if within_limit:
                    self.assertEqual(gaps, [])
                else:
                    self.assertIn('Final soak heap differs from its baseline by more than 10%', gaps)

        session = measured_session()
        session['samples'][0]['memory']['usedSize'] = session['before']['heapBytes'] = 0
        self.assertIn('Soak requires a positive baseline heap sample', soak_gaps(session))

    def test_metadata_totals_cannot_replace_samples(self):
        session=measured_session();del session['samples'];self.assertTrue(soak_gaps(session))
    def test_short_clocks_duplicate_cycles_and_changed_counters_reject(self):
        for change in ['short','duplicate','counter','socket','schedule','clock']:
            session=deepcopy(measured_session())
            if change=='short':session['samples'][-1]['elapsedMs']=28799999
            if change=='duplicate':session['samples'][3]=session['samples'][2]
            if change=='counter':session['after']['listeners']=9
            if change=='socket':session['samples'][4]['sockets']=[]
            if change=='schedule':session['samples'][1]['elapsedMs']=1000
            if change=='clock':session['samples'][-1]['at']='2026-10-25T00:10:00+00:00'
            self.assertTrue(soak_gaps(session),change)


if __name__=='__main__':unittest.main()
