"""Seal the server-gate web distributions for the C# mutation harness."""
import json
from pathlib import Path
import re
import shutil
from release_evidence import sha256


def provision_web_fixtures(source: Path, target: Path, evidence_root: Path | None = None) -> dict:
    evidence_root=evidence_root or source
    registry=json.loads((evidence_root/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
    receipt=json.loads((evidence_root/'.test-results/server-verification.json').read_text(encoding='utf-8'))
    if receipt.get('passed') is not True or not isinstance(receipt.get('hashes'),dict):
        raise ValueError('passing server fixture receipt is required')
    versions=('12.0','12.1','12.2','12.3')
    stable={row['minor']:row for row in registry['servers'] if row.get('channel')=='stable' and row.get('required') is True}
    if set(stable)!=set(versions):raise ValueError('required stable web versions changed')
    fixtures={}
    for version in versions:
        runtime='.test-results/rig-runtime-'+version+('' if version=='12.2' else '/jellyfin')
        if stable[version].get('runtime')!=runtime:raise ValueError('unexpected web runtime path: '+version)
        for name in ('index.html','main.jellyfin.bundle.js'):
            relative=runtime+'/jellyfin-web/'+name
            digest=receipt['hashes'].get(relative)
            src,dst=source/relative,target/relative
            if not isinstance(digest,str) or not re.fullmatch(r'[0-9a-f]{64}',digest) or not src.is_file() or not src.stat().st_size or sha256(src)!=digest:
                raise ValueError('missing or stale server web fixture: '+relative)
            dst.parent.mkdir(parents=True,exist_ok=True)
            if dst.exists():
                if not dst.is_file() or sha256(dst)!=digest:raise ValueError('conflicting copied web fixture: '+relative)
            else:shutil.copy2(src,dst)
            if sha256(src)!=digest or sha256(dst)!=digest:raise ValueError('web fixture changed during copy: '+relative)
            fixtures[relative]=digest
    manifest=target/'.test-results/mutation-web-fixtures.json'
    manifest.write_text(json.dumps({'schema':'mutation-web-fixtures/v1','fixtures':fixtures},indent=2)+'\n',encoding='utf-8',newline='\n')
    return fixtures
