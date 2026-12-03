"""Focused contracts for disk-full native phase dispatch."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools/rig'))
import disk_full_install as lane


class NativePhaseTest(unittest.TestCase):
    def test_prepared_file_identity_mismatch_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            out=Path(temp)
            files={name:{'volumeSerial':'v','fileId':name,'sha256':'h'} for name in ('config','plugins','oldDll','settings')}
            (out/'path-observation-prepare.json').write_text(json.dumps({'after':{'files':files}}),encoding='utf-8')
            current={'files':{name:dict(value) for name,value in files.items()}}
            current['files']['oldDll']['fileId']='different'
            with self.assertRaisesRegex(ValueError,'prepared identity'):
                lane._require_prepared_identity(out,current)

    def test_all_required_runtime_paths_are_distinct(self):
        paths = [lane.runtime_for(minor) for minor in lane.RUNTIMES]
        self.assertEqual(4, len(set(paths)))
        with self.assertRaises(ValueError):
            lane.runtime_for('13.0')

    def test_baseline_and_exhausted_dispatch_old_dll(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp)
            (out / 'before.json').write_text(json.dumps({'oldDll': 'old-hash'}), encoding='utf-8')
            with patch.object(lane, 'native_data', return_value=(out / 'data', out / 'plugins')), \
                 patch.object(lane, 'runtime_for', return_value=out / 'runtime'), \
                 patch.object(lane, 'observe_phase_boundary', return_value={'files':{name:{'volumeSerial':'v','fileId':name,'sha256':'h'} for name in ('config','plugins','oldDll','settings')}}), \
                 patch.object(lane, '_require_prepared_identity'), \
                 patch.object(lane, 'write_phase_observation'), \
                 patch.object(lane, 'observe', return_value={'healthy': True}) as observe, \
                 patch.object(lane, 'inventory') as inventory:
                lane.native_phase(out, out, '12.0', 'baseline')
                self.assertTrue(observe.call_args.kwargs['baseline'])
                self.assertEqual('old-hash', observe.call_args.args[5])
                lane.native_phase(out, out, '12.3', 'exhausted')
                self.assertFalse(observe.call_args.kwargs['baseline'])
                self.assertEqual('12.3', observe.call_args.args[1])
                self.assertEqual(2, inventory.call_count)


if __name__ == '__main__':
    unittest.main()
