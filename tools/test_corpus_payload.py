"""Verify the fixture's active HTML control in all three actual browser engines."""
from pathlib import Path
import json,subprocess
from release_evidence import ROOT,capture_inputs,write_receipt

if __name__=='__main__':
    inputs=[Path(__file__),ROOT/'tools/test_corpus_payload.cjs',ROOT/'tools/report_test_results.cjs',ROOT/'tools/rig/make_library.py',ROOT/'tools/browser/offline_launch.cjs',ROOT/'plugin/tools/rig/e2e/firefox-offline-policies.json',ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json',ROOT/'tools/release_evidence.py']
    consumed=capture_inputs(inputs)
    command=['node','--test','--test-reporter='+(ROOT/'tools/report_test_results.cjs').as_uri(),str(ROOT/'tools/test_corpus_payload.cjs')]
    run=subprocess.run(command,cwd=ROOT,capture_output=True,text=True,encoding='utf-8',timeout=90)
    log=ROOT/'.test-results/corpus-payload-browser.log';log.write_text(run.stdout+run.stderr,encoding='utf-8',newline='\n')
    try:result=json.loads(run.stdout)
    except (ValueError,TypeError):result={'passed':False,'tests':[]}
    details=ROOT/'.test-results/corpus-payload-browser-details.json'
    try:observed=json.loads(details.read_text(encoding='utf-8'))
    except (OSError,ValueError):observed=[]
    passed=run.returncode==0 and result.get('passed') is True and len(result.get('tests',[]))==3 and len(observed)==3 and {row['engine'] for row in observed}=={'chromium','firefox','webkit'} and all(row.get('passed') is True for row in observed) and capture_inputs(inputs)==consumed
    write_receipt(ROOT/'.test-results/corpus-payload-verification.json',{'passed':passed,'tests':result.get('tests',[]),'observations':observed,'exitCode':run.returncode,'consumed_inputs':{**consumed,**capture_inputs([details] if details.is_file() else [])},'scope':'Fixture control sensitivity only; not a plugin XSS execution pass.'})
    print('Corpus payload real-browser controls:', 'PASS' if passed else 'FAIL')
    raise SystemExit(0 if passed else 1)
