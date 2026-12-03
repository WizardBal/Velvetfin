"""Synthetic controls for finalized browser evidence; no browser execution claimed."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from release_evidence import read_browser_receipt

ROOT=Path(__file__).resolve().parents[1]


class BrowserReceipt(unittest.TestCase):
    def setUp(self):
        self.temporary=tempfile.TemporaryDirectory(prefix='browser-receipt-')
        self.root=Path(self.temporary.name)
        self.path=self.root/'browser-verification.json'
        self.gate=self.root/'browser-gate.lock'
        self.guard=self.root/'browser-gate.lock.publish'
        self.retained=self.root/'browser-runs/fixture/final-receipt.json'
        self.report={'passed':True,'run':'fixture','fixtureOnly':True,
                     'finalization':{'protocol':'browser-gate-finalization-v1',
                                     'receipt':'browser-runs/fixture/final-receipt.json'}}
        self.write()

    def tearDown(self):
        self.temporary.cleanup()

    def write(self):
        raw=(json.dumps(self.report,indent=2)+'\n').encode()
        self.path.write_bytes(raw)
        self.retained.parent.mkdir(parents=True,exist_ok=True)
        self.retained.write_bytes(raw)

    def test_reader_accepts_exact_finalization_and_rejects_legacy_green(self):
        report,raw=read_browser_receipt(self.path,with_bytes=True)
        self.assertEqual(report,self.report)
        self.assertEqual(raw,self.retained.read_bytes())
        self.assertFalse(self.guard.exists())
        self.path.write_text('{"passed":true}',encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'not finalized'):read_browser_receipt(self.path)
        self.assertFalse(self.guard.exists())

    def test_active_gate_and_publication_failure_block_a_green_json_flag(self):
        for lock in [self.gate,self.guard]:
            lock.write_text('another owner',encoding='utf-8')
            try:
                with self.assertRaisesRegex(ValueError,'active|cleanup failed'):read_browser_receipt(self.path)
                self.assertEqual(lock.read_text(encoding='utf-8'),'another owner')
            finally:lock.unlink()

    def test_missing_changed_or_escaping_run_evidence_is_rejected(self):
        self.retained.unlink()
        with self.assertRaises(OSError):read_browser_receipt(self.path)
        self.retained.write_text('{}',encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'changed'):read_browser_receipt(self.path)
        for relative in ['../other.json','/absolute.json','C:/absolute.json','browser-runs//receipt.json']:
            self.report['finalization']['receipt']=relative;self.write()
            with self.assertRaisesRegex(ValueError,'not finalized'):read_browser_receipt(self.path)
        self.assertFalse(self.guard.exists())

    def test_replaced_reader_mutex_is_retained(self):
        close=os.close
        def replaced(descriptor):
            close(descriptor)
            self.guard.rename(self.root/'old-publication-lock')
            self.guard.write_text('new owner',encoding='utf-8')
        with patch('release_evidence.os.close',side_effect=replaced):
            with self.assertRaisesRegex(ValueError,'publication lock was replaced'):read_browser_receipt(self.path)
        self.assertEqual(self.guard.read_text(encoding='utf-8'),'new owner')

    def test_timestamp_settlement_does_not_change_file_identity(self):
        fstat=os.fstat
        def unsettled(descriptor):
            identity=fstat(descriptor)
            return SimpleNamespace(st_dev=identity.st_dev,st_ino=identity.st_ino,
                                   st_ctime_ns=identity.st_ctime_ns-10000000)
        with patch('release_evidence.os.fstat',side_effect=unsettled):
            self.assertEqual(read_browser_receipt(self.path),self.report)
        self.assertFalse(self.guard.exists())

    def test_publication_nonce_uses_binary_io_and_exact_ascii_bytes(self):
        open_file=os.open;loads=json.loads;flags=[];contents=[]
        def capture_open(path,options,*args):
            flags.append(options)
            return open_file(path,options,*args)
        def inspect_nonce(raw):
            contents.append(self.guard.read_bytes())
            return loads(raw)
        with patch('release_evidence.os.open',side_effect=capture_open),patch('release_evidence.json.loads',side_effect=inspect_nonce):
            self.assertEqual(read_browser_receipt(self.path),self.report)
        self.assertEqual(len(flags),1)
        if hasattr(os,'O_BINARY'):self.assertTrue(flags[0]&os.O_BINARY)
        self.assertEqual(len(contents),1)
        self.assertEqual(len(contents[0]),64)
        self.assertRegex(contents[0],b'^[0-9a-f]{64}$')
        self.assertFalse(self.guard.exists())

    def test_changed_nonce_on_the_same_inode_is_retained(self):
        close=os.close
        def overwritten(descriptor):
            close(descriptor)
            self.guard.write_bytes(b'other owner nonce\n')
        with patch('release_evidence.os.close',side_effect=overwritten):
            with self.assertRaisesRegex(ValueError,'publication lock was replaced'):read_browser_receipt(self.path)
        self.assertEqual(self.guard.read_bytes(),b'other owner nonce\n')

    def test_repeated_consumer_reads_release_the_mutex_between_lanes(self):
        def level():
            self.assertEqual(read_browser_receipt(self.path),self.report)
            self.assertFalse(self.guard.exists())
        for _ in range(3):
            level()
            level()

    def test_node_writer_and_python_reader_share_finalization_and_mutex(self):
        helper=ROOT/'tools/browser_gate_lock.cjs'
        script="""const gate=require(process.argv[1]),path=require('node:path');
const root=process.argv[2];
const owner=gate.begin({lockPath:path.join(root,'browser-gate.lock'),receiptPath:path.join(root,'browser-verification.json'),
 runReceiptPath:path.join(root,'browser-runs/node-control/final-receipt.json'),run:'node-control',partial:{passed:false}});
gate.finish(owner,{passed:true,fixtureOnly:true});"""
        result=subprocess.run(['node','-e',script,str(helper),str(self.root)],capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(read_browser_receipt(self.path)['run'],'node-control')
        before=self.path.read_bytes()
        loads=json.loads
        attempted=[]
        def competing(raw):
            attempted.append(subprocess.run(['node','-e',script,str(helper),str(self.root)],capture_output=True,text=True))
            return loads(raw)
        with patch('release_evidence.json.loads',side_effect=competing):read_browser_receipt(self.path)
        self.assertEqual(len(attempted),1)
        self.assertNotEqual(attempted[0].returncode,0)
        self.assertIn('EEXIST',attempted[0].stderr)
        self.assertEqual(self.path.read_bytes(),before)
        self.assertFalse(self.gate.exists())
        self.assertFalse(self.guard.exists())


if __name__=='__main__':unittest.main()
