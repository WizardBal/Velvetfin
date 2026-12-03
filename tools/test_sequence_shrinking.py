"""Retain actual Node assertion results for independent sequence minimization."""
from collections import Counter
from pathlib import Path
import json,subprocess
from release_evidence import ROOT,capture_inputs,write_receipt

EXPECTED_ASSERTIONS = {
    'tools/test_sequence_shrinking.cjs': 9,
    'tools/test_access_oracle.cjs': 4,
    'tools/test_lifecycle_findings.cjs': 5,
    'tools/test_offline_accounting.cjs': 8,
    'tools/test_fault_body_observer.cjs': 6,
    'tools/test_availability_faults.cjs': 8,
    'tools/test_availability_websocket.cjs': 7,
    'tools/test_preference_ack.cjs': 3,
    'tools/test_image_fault.cjs': 2,
    'tools/test_websocket_wire.cjs': 6,
    'plugin/tools/rig/e2e/shortest-subsequence.test.js': 2,
    'plugin/tools/rig/e2e/failure-screenshot.test.js': 14,
}


def complete_assertion_set(tests):
    actual = [(row['file'], row['name']) for row in tests if isinstance(row, dict)
              and isinstance(row.get('file'), str) and isinstance(row.get('name'), str) and row['name']]
    return (len(actual) == len(tests) == len(set(actual))
            and Counter(file for file, _ in actual) == EXPECTED_ASSERTIONS)


if __name__=='__main__':
    test_files=[ROOT/name for name in EXPECTED_ASSERTIONS]
    files=[Path(__file__),*test_files,ROOT/'tools/report_test_results.cjs',ROOT/'plugin/tools/rig/e2e/faults.js',ROOT/'plugin/tools/rig/e2e/sequence-failures.js',ROOT/'plugin/tools/rig/e2e/allowed-items.js',ROOT/'plugin/tools/rig/e2e/lifecycle-findings.js',ROOT/'plugin/tools/rig/e2e/lifecycle.js',ROOT/'plugin/tools/rig/e2e/offline-proof.js',ROOT/'plugin/tools/rig/e2e/fault-body-observer.js',ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json',ROOT/'tools/release_evidence.py']
    files.extend(ROOT/'plugin/tools/rig/e2e'/name for name in ['availability-faults.js','availability-websocket.js','fault-proxy.js','websocket-wire.js','native-body.js','run.js','playwright.js','metrics.js','journeys.json','native-warning-allowlist.json','native-session.js','cdp.js','firefox-offline-prefs.json','firefox-offline-policies.json'])
    files.extend(ROOT/'plugin/tools/rig/e2e'/name for name in ['native-auth-transition.js','native-auth-audit.js','native-probe-auth.js','native-hls-qualification.js'])
    files.extend(ROOT/'plugin/tools/rig/e2e'/name for name in ['failure-screenshot.js','program.js','lifecycle-cli.js','sequence-settlement.js'])
    files.append(ROOT/'tools/test-deps/node_modules/playwright-core/lib/coreBundle.js')
    consumed=capture_inputs(files)
    command=['node','--test','--test-reporter='+(ROOT/'tools/report_test_results.cjs').as_uri(),*map(str,test_files)]
    run=subprocess.run(command,cwd=ROOT,capture_output=True,text=True,encoding='utf-8',timeout=60)
    log=ROOT/'.test-results/sequence-shrinking-tooling.log';log.write_text(run.stdout+run.stderr,encoding='utf-8',newline='\n')
    try:result=json.loads(run.stdout)
    except (ValueError,TypeError):result={'passed':False,'tests':[],'error':'Actual Node reporter did not return its assertion results'}
    passed=run.returncode==0 and result.get('passed') is True and complete_assertion_set(result.get('tests',[])) and capture_inputs(files)==consumed
    write_receipt(ROOT/'.test-results/sequence-shrinking-verification.json',{**result,'passed':passed,'command':command,'exitCode':run.returncode,'consumed_inputs':consumed,'log':log.relative_to(ROOT).as_posix()})
    print('Sequence minimization:',len(result.get('tests',[])),'actual assertions:', 'PASS' if passed else 'FAIL')
    raise SystemExit(0 if passed else 1)
