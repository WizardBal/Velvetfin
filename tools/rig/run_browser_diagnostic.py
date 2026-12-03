"""Execute one named browser diagnostic with frozen inputs on an owned rig.

These mechanics/profile diagnostics never replace a release lane or its counts.
"""
import argparse,json
from datetime import datetime,timezone
from pathlib import Path
from run_matrix import ROOT,execute,freeze

ENTRIES={
    'metrics':'metrics-preflight.js',
    'visibility':'visibility-preflight.js',
    'timeline':'performance-timeline-diagnostic-cli.js',
    'stock-performance':'performance-stock-cli.js',
}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('diagnostic',choices=ENTRIES)
    parser.add_argument('--zip',type=Path,required=True)
    args=parser.parse_args();archive=args.zip.resolve()
    if not archive.is_file():parser.error('Exact candidate ZIP missing')
    entry=ENTRIES[args.diagnostic]
    if not (ROOT/'plugin/tools/rig/e2e'/entry).is_file():parser.error('Diagnostic entry is not ready')
    fixture=ROOT/'.test-results/rig-library-corpus-v2'
    if not (fixture/'manifest.json').is_file():parser.error('Verified format2 small fixture missing')
    bundle,consumed=freeze()
    registry=json.loads((bundle/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
    runtime=ROOT/next(row['runtime'] for row in registry['servers'] if row['minor']=='12.2')
    output=ROOT/'.test-results/browser-diagnostics'/datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ');output.mkdir(parents=True)
    extra=['--browser-entry',entry,'--journeys=','--engine','chromium','--layout','desktop','--fixture-profile','healthy-art','--library-root',str(fixture)]
    # The performance lane measures the root webroot; match that actual URL
    # for timeline diagnostics rather than profiling the proxy fixture.
    if args.diagnostic not in ['timeline']:extra.extend(['--base-url','/jellyfin'])
    if args.diagnostic in ['stock-performance']:extra.append('--stock-control')
    result=execute(('12.2-'+args.diagnostic,runtime,extra),bundle,archive,output,consumed)
    compact={key:result.get(key) for key in ['name','passed','exitCode','durationSeconds','receiptDirectory','log','zipSha256']}
    report={'diagnosticOnly':True,'execution':compact,'excludedClaims':['complete matrix','eight-hour duration','release qualification']}
    print(json.dumps(report),flush=True)
    return 0 if result['passed'] else 1

if __name__=='__main__':raise SystemExit(main())
