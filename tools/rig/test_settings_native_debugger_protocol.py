"""CDB piped-output protocol controls; no process/debugger is launched."""
import importlib.util
from pathlib import Path
import queue
import unittest
from unittest import mock
import uuid

spec = importlib.util.spec_from_file_location('settings_native_crash_observer', Path(__file__).with_name('settings_native_crash_observer.py'))
observer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(observer)


class NativeDebuggerProtocol(unittest.TestCase):
    marker_uuid = uuid.UUID('bf0297ea-153b-4c76-a867-12505c1c5630')
    marker = 'VF_END_' + marker_uuid.hex

    def debugger(self, lines):
        debugger = observer.Debugger.__new__(observer.Debugger)
        debugger.lines = queue.Queue()
        debugger.running = False
        debugger.send = mock.Mock()
        for line in lines:
            debugger.lines.put(line)
        return debugger

    def command(self, debugger, command):
        with mock.patch.object(observer.uuid, 'uuid4', return_value=self.marker_uuid):
            return debugger.command(command, timeout=0.1)

    def test_retained_run2_attach_prompt_is_a_real_completion_marker(self):
        # Exact framing from the failed run-2 transcript: command text is NOT
        # echoed and .echo output follows CDB's non-newline user-mode prompt.
        lines = ['ntdll!DbgBreakPoint:\n', '00007ffd`92c03f40 cc int 3\n',
                 '0:024> VF_ATTACH\n', '0:024> ' + self.marker + '\n']
        debugger = self.debugger(lines)
        result = self.command(debugger, '.echo VF_ATTACH')
        self.assertIn('VF_ATTACH\n', result)
        self.assertNotIn('0:024>', result)
        self.assertNotIn(self.marker, result)
        self.assertEqual(debugger.send.call_args_list,
                         [mock.call('.echo VF_ATTACH'), mock.call('.echo ' + self.marker)])
        self.assertFalse(debugger.running)
        self.assertEqual(lines[-1], '0:024> ' + self.marker + '\n')

    def test_bare_and_repeated_prompt_markers_work_without_accepting_echoed_commands(self):
        for marker_line in (self.marker + '\n', '0:024> ' + self.marker + '\r\n',
                            '0:024> 0:024> ' + self.marker + '\n'):
            with self.subTest(marker=marker_line):
                debugger = self.debugger(['0:024> .echo ' + self.marker + '\n', marker_line])
                result = self.command(debugger, 'g')
                self.assertEqual(result, '.echo ' + self.marker + '\n')
                self.assertFalse(debugger.running)

    def test_prompt_framed_hit_and_register_output_are_parsed(self):
        debugger = self.debugger(['0:024> VF_HIT_WRITE\n', '0:024> ' + self.marker + '\n'])
        self.assertEqual(self.command(debugger, 'g'), 'VF_HIT_WRITE\n')
        debugger = self.debugger(['0:024> VF_REG 44 8 14 0 1000 123 2000 3000\n',
                                 '0:024> ' + self.marker + '\n'])
        with mock.patch.object(observer.uuid, 'uuid4', return_value=self.marker_uuid):
            self.assertEqual(debugger.registers(), [0x44, 8, 0x14, 0, 0x1000, 0x123, 0x2000, 0x3000])

    def test_retained_run4_information_class_uses_only_its_native_ulong(self):
        # The old poi read joined the real enum DWORD 0x14 with unrelated high
        # stack data 0x101, so the actual prepared boundary was skipped.
        debugger = self.debugger(['0:018> VF_REG b80 deadbeef00000008 10100000014 8 a067bc3a8 b318 7ffd92c42220 7ffd901c1554\n',
                                 '0:018> ' + self.marker + '\n'])
        with mock.patch.object(observer.uuid, 'uuid4', return_value=self.marker_uuid):
            arguments = debugger.registers()
        self.assertEqual(arguments[0], 0xb80)
        self.assertEqual(arguments[1:3], [8, 20])
        self.assertEqual(arguments[6:], [0x7ffd92c42220, 0x7ffd901c1554])
        self.assertTrue(observer.native_boundary_matches('prepared', 'SET', arguments[1], arguments[2]))
        command = debugger.send.call_args_list[0].args[0]
        self.assertIn('dwo(@rsp+0x28)', command)
        self.assertNotIn('poi(@rsp+0x28)', command)

    def test_prepared_selector_requires_the_real_truncate_syscall_shape(self):
        self.assertTrue(observer.native_boundary_matches('prepared', 'SET', 8, 20))
        for kind, length, information_class in (('WRITE', 8, 20), ('FLUSH', 8, 20),
                                                ('SET', 4, 20), ('SET', 8, 14), ('SET', 8, 10)):
            with self.subTest(kind=kind, length=length, information_class=information_class):
                self.assertFalse(observer.native_boundary_matches('prepared', kind, length, information_class))

    def test_command_echo_embedded_suffix_and_foreign_markers_fail_closed(self):
        for line in ('0:024> .echo ' + self.marker + '\n',
                     'log text 0:024> ' + self.marker + '\n',
                     '0:024> ' + self.marker + '-suffix\n',
                     '0:024> VF_END_00000000000000000000000000000000\n'):
            with self.subTest(line=line):
                debugger = self.debugger([line, None])
                with self.assertRaisesRegex(RuntimeError, 'exited before'):
                    self.command(debugger, 'g')
                self.assertTrue(debugger.running)

    def test_prompt_framed_command_error_cannot_be_readiness_or_a_boundary(self):
        debugger = self.debugger(['0:024> Syntax error\n', '0:024> ' + self.marker + '\n'])
        with self.assertRaisesRegex(RuntimeError, 'command error'):
            self.command(debugger, '.echo VF_ATTACH')


if __name__ == '__main__':
    unittest.main()
