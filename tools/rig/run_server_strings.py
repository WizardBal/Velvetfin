"""Run an explicit B.5 subset or all117 cases with frozen real-rig inputs.

This independent driver never writes a complete release-matrix receipt.
"""
import argparse,json,os
from datetime import datetime,timezone
from pathlib import Path
from run_matrix import ROOT,execute,freeze
from release_evidence import capture_inputs

FAMILIES=('names','overviews','genres','studios','tags','collection-names','library-names','usernames','person-names')
# URL case11 uses the same actual scoped upstream DTO/native consumer path for
# each declared family. This annotation claims traceability, never execution.
# proves: VF-0449, VF-0450, VF-0451, VF-0452, VF-0453, VF-0454, VF-0455, VF-0456, VF-0457
CASES=tuple(f'{family}/{index:02}' for family in FAMILIES for index in range(13))

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip',type=Path,required=True)
    parser.add_argument('--runtime',choices=['12.0','12.1','12.2','12.3'],default='12.2')
    parser.add_argument('--only-case',action='append',choices=CASES,help='Explicit diagnostic case; repeat to select a subset. Omit to execute all117.')
    args=parser.parse_args();archive=args.zip.resolve()
    if not archive.is_file():parser.error('Exact candidate ZIP missing')
    selected=list(dict.fromkeys(args.only_case or []))
    fixture=ROOT/'.test-results/rig-library-corpus-v2'
    if not (fixture/'manifest.json').is_file():parser.error('Verified format2 small fixture missing')
    bundle,consumed=freeze();selection=bundle/'server-string-selection.json';selection.write_text(json.dumps({'diagnosticOnly':bool(selected),'selectedCases':selected,'requiredCases':117},indent=2)+'\n',encoding='utf-8',newline='\n');consumed.update(capture_inputs([selection]))
    registry=json.loads((bundle/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
    runtime=ROOT/next(row['runtime'] for row in registry['servers'] if row['minor']==args.runtime)
    output=ROOT/'.test-results/server-string-runs'/datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ');output.mkdir(parents=True)
    extra=['--browser-entry','server-string-cli.js','--journeys=','--engine','chromium','--layout','desktop','--base-url','/jellyfin','--fixture-profile','healthy-art','--library-root',str(fixture)]
    previous=os.environ.get('VELVETFIN_STRING_SELECTION');os.environ['VELVETFIN_STRING_SELECTION']=str(selection)
    try:result=execute((args.runtime+'-server-strings-diagnostic' if selected else args.runtime+'-server-strings',runtime,extra),bundle,archive,output,consumed)
    finally:
        if previous is None:os.environ.pop('VELVETFIN_STRING_SELECTION',None)
        else:os.environ['VELVETFIN_STRING_SELECTION']=previous
    print(json.dumps({'diagnosticOnly':bool(selected),'selectedCases':selected,'execution':{key:result.get(key) for key in ['name','passed','exitCode','durationSeconds','receiptDirectory','log','zipSha256']},'releaseMatrixQualified':False}),flush=True)
    return 0 if result['passed'] else 1

if __name__=='__main__':raise SystemExit(main())
