"""Compare retained journey PNGs and prepare an explicit, hash-bound human review.

Normal execution never approves images. --approve-manifest accepts only the
digest of an already prepared review after a person reviewed that exact gallery.
"""
from __future__ import annotations
import argparse
from datetime import datetime,timezone
from html import escape
import json
from pathlib import Path
import shutil
import subprocess
import sys
from release_evidence import ROOT,capture_inputs,confined,freshness,identity,sha256,write_receipt

OUT=ROOT/'.test-results'
BASELINE=OUT/'approved-screenshots/approved-set.json'

def read(path):return json.loads(path.read_text(encoding='utf-8'))
def save(path,data):path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
def same_release(first,second):return all(first.get(key)==second.get(key) for key in ['version','sourceSha256','dllSha256','zipSha256'])

def retained(directory,reference):
    original=Path(reference['path'])
    # The producer copies the exact journey tree from its disposable server.
    parts=original.parts
    if 'journeys' not in parts:raise ValueError('Screenshot is outside the retained journey tree')
    index=len(parts)-1-list(reversed(parts)).index('journeys')
    target=directory/'journeys'/Path(*parts[index+1:])
    if not target.resolve().is_relative_to((ROOT/'.test-results').resolve()) or not target.resolve().is_relative_to((directory/'journeys').resolve()) or not target.is_file() or sha256(target)!=reference.get('sha256'):
        raise ValueError('Retained screenshot is missing or changed: '+str(target))
    return target

def prepare(archive):
    before=identity(ROOT,archive)
    folder=OUT/'screenshots'/datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ');folder.mkdir(parents=True)
    images=folder/'images';images.mkdir();inputs=[Path(__file__),ROOT/'tools/screenshot_pixels.cjs',ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json',ROOT/'tools/test-deps/node_modules/playwright-core/lib/utilsBundle.js']
    if BASELINE.is_file():inputs.append(BASELINE)
    rig_path=OUT/'rig-verification.json'
    inputs.append(rig_path)
    consumed=capture_inputs(inputs)
    approved=read(BASELINE) if BASELINE.is_file() else {'entries':{}}
    rig=read(rig_path)
    errors=freshness(rig,ROOT,archive,require_zip=True)
    if errors:raise ValueError('Screenshot source rig receipt is stale: '+'; '.join(errors))
    selected_rows=[test for test in rig.get('tests',[]) if test.get('journey') and test.get('passed') is True]
    selected={(test.get('artifact'),test['name']) for test in selected_rows}
    if len(selected)!=len(selected_rows):raise ValueError('Duplicate selected screenshot journey')
    entries={};jobs=[];seen=set()
    for directory in sorted((OUT/'rig-receipts').glob('run-*')):
        summary=directory/'run-summary.json';program=directory/'journeys/program-receipt.json'
        if not summary.is_file() or not program.is_file():continue
        consumed.update(capture_inputs([summary,program]))
        run=read(summary)
        if run.get('releaseEligible') is not True or run.get('pluginZipSha256')!=before['zipSha256'] or run.get('pluginDllSha256')!=before['dllSha256']:continue
        sealed=run.get('sealedCandidateIdentity',{})
        if not same_release(sealed,before):continue
        for record in read(program).get('records',[]):
            observation=record.get('observations') or {}
            named=run['runtimeVersion']+'/'+record['name']
            if (program.relative_to(ROOT).as_posix(),named) not in selected:continue
            if record.get('status')!='pass' or not observation.get('journey'):raise ValueError('Selected screenshot journey is not a passing named execution: '+named)
            steps=observation.get('steps')
            if not isinstance(steps,list) or not steps:raise ValueError('Selected journey has no retained screenshot steps: '+named)
            if len({step['name'] for step in steps})!=len(steps):raise ValueError('Selected journey has duplicate screenshot step names: '+named)
            seen.add((program.relative_to(ROOT).as_posix(),named))
            for step in steps:
                reference=step.get('screenshot')
                if not isinstance(reference,dict):raise ValueError('Journey step has no hash-bound screenshot')
                source=retained(directory,reference);digest=sha256(source);target=images/(digest+'.png')
                consumed.update(capture_inputs([source]))
                if not target.exists():shutil.copy2(source,target)
                if sha256(target)!=digest:raise ValueError('Screenshot changed while it was copied')
                key='/'.join([run['runtimeVersion'],record['name'],step['name']])
                entry={'name':key,'current':target.relative_to(ROOT).as_posix(),'sha256':digest,'source':source.relative_to(ROOT).as_posix(),'status':'new','passed':False}
                if key in entries:
                    if entries[key]['sha256']!=digest:raise ValueError('Conflicting screenshots for the same named execution: '+key)
                    continue
                baseline=approved.get('entries',{}).get(key)
                if baseline:
                    original=confined(ROOT,baseline['image'])
                    if not original.is_file() or sha256(original)!=baseline['sha256']:raise ValueError('Approved baseline bytes changed: '+key)
                    consumed.update(capture_inputs([original]))
                    copied=images/('baseline-'+baseline['sha256']+'.png')
                    if not copied.exists():shutil.copy2(original,copied)
                    if sha256(copied)!=baseline['sha256']:raise ValueError('Approved baseline changed while it was copied')
                    entry['baseline']=copied.relative_to(ROOT).as_posix();entry['baselineSha256']=baseline['sha256']
                    diff=images/('diff-'+digest+'-'+baseline['sha256']+'.png')
                    jobs.append({'name':key,'current':str(target),'baseline':str(copied),'diff':str(diff)})
                else:
                    # Decode new PNGs too. Valid bytes still require approval;
                    # a successful self-comparison never approves a new image.
                    jobs.append({'name':key,'current':str(target),'baseline':str(target),'diff':None,'initial':True})
                entries[key]=entry
    if selected-seen:raise ValueError('Selected journeys lack retained screenshot programs: '+', '.join(sorted(name for _,name in selected-seen)))
    save(folder/'compare-inputs.json',jobs)
    if jobs:
        process=subprocess.run(['node',str(ROOT/'tools/screenshot_pixels.cjs'),str(folder/'compare-inputs.json'),str(folder/'compare-results.json')],cwd=ROOT,capture_output=True,encoding='utf-8')
        if process.returncode:
            (folder/'compare-error.log').write_text(process.stdout+process.stderr,encoding='utf-8',newline='\n')
            process.check_returncode()
        for result in read(folder/'compare-results.json'):
            if result.get('initial'):
                entries[result['name']]['dimensions']={key:result['result'][key] for key in ['width','height']}
                continue
            entry=entries[result['name']];entry['comparison']=result['result'];entry['passed']=result['result']['equal'];entry['status']='unchanged' if entry['passed'] else 'changed'
            if Path(result['diff']).is_file():entry['diff']=Path(result['diff']).relative_to(ROOT).as_posix()
    if not same_release(before,identity(ROOT,archive)):raise ValueError('Release changed during screenshot capture')
    if capture_inputs(list(consumed))!=consumed:raise ValueError('Screenshot inputs changed during comparison')
    consumed.update(capture_inputs([path for path in folder.rglob('*') if path.is_file()]))
    review={'identity':before,'entries':list(entries.values()),'consumed_inputs':consumed,'approved':False}
    save(folder/'review.json',review)
    gallery(folder,review)
    return folder,review

def gallery(folder,review):
    def picture(relative,label):
        return '<figure><figcaption>'+label+'</figcaption><a href="'+escape(Path(relative).relative_to(folder.relative_to(ROOT)).as_posix(),quote=True)+'"><img loading="lazy" src="'+escape(Path(relative).relative_to(folder.relative_to(ROOT)).as_posix(),quote=True)+'" alt="'+label+'"></a></figure>'
    rows=[]
    for item in review['entries']:
        images=picture(item['current'],'Candidate')
        if item.get('baseline'):images+=picture(item['baseline'],'Last approved')
        if item.get('diff'):images+=picture(item['diff'],'Pixel differences')
        rows.append('<article><h2>'+escape(item['name'])+'</h2><p>'+escape(item['status'])+'</p><div>'+images+'</div><pre>'+escape(json.dumps(item.get('comparison',{}),indent=2))+'</pre></article>')
    digest=sha256(folder/'review.json')
    body='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Velvetfin screenshot review</title><style>body{font:16px system-ui;margin:24px;background:#fafafa;color:#17212b}article{border-top:1px solid #ccc;margin-top:32px}article>div{display:flex;gap:16px;flex-wrap:wrap}figure{margin:0;max-width:45%}img{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>Velvetfin screenshot review</h1><p>Review every new or changed image. Approval is never automatic.</p><p>Exact review SHA-256: <code>'+digest+'</code></p>'+''.join(rows)+'</html>'
    (folder/'index.html').write_text(body,encoding='utf-8',newline='\n')

def approve(folder,review,digest,approved_by,archive):
    if sha256(folder/'review.json')!=digest:raise ValueError('Approval digest does not match the prepared review')
    if not approved_by.strip():raise ValueError('Name of the person who approved this review is required')
    if not review['entries']:raise ValueError('Cannot approve an empty screenshot set')
    if not same_release(review['identity'],identity(ROOT,archive)):raise ValueError('The reviewed release changed before approval')
    for relative,expected in review['consumed_inputs'].items():
        if sha256(confined(ROOT,relative))!=expected:raise ValueError('Review input changed before approval: '+relative)
    entries={}
    for entry in review['entries']:
        source=confined(ROOT,entry['current'])
        if sha256(source)!=entry['sha256']:raise ValueError('Reviewed image bytes changed')
        target=BASELINE.parent/'images'/(entry['sha256']+'.png');target.parent.mkdir(parents=True,exist_ok=True)
        if not target.exists():shutil.copy2(source,target)
        if sha256(target)!=entry['sha256']:raise ValueError('Stored approved image bytes changed')
        entries[entry['name']]={'image':target.relative_to(ROOT).as_posix(),'sha256':entry['sha256']}
        entry['passed']=True;entry['status']='explicitly approved'
    approval={'review':str((folder/'review.json').relative_to(ROOT)),'reviewSha256':digest,'approvedBy':approved_by,'approvedAt':datetime.now(timezone.utc).isoformat(),'identity':review['identity'],'entries':entries}
    if BASELINE.is_file():shutil.copy2(BASELINE,folder/'previous-approved-set.json')
    save(BASELINE,approval)
    save(folder/'approval.json',approval)
    review['approved']=True;review['approval']=approval

def publish(folder,review,archive):
    approval=review.get('approval')
    approval_ref={key:approval[key] for key in ['review','reviewSha256','approvedBy','approvedAt']} if approval else None
    tests=[{'name':entry['name'],'passed':entry['passed'],'behaviours':[],'screenshot':entry['current'],'comparison':entry.get('comparison'),'approval':approval_ref} for entry in review['entries']]
    changes=[entry for entry in review['entries'] if entry['status']!='unchanged']
    pending=[entry for entry in review['entries'] if not entry['passed']]
    inputs={**review['consumed_inputs'],**capture_inputs([folder/'review.json',folder/'index.html'])}
    if review.get('approved'):inputs.update(capture_inputs([folder/'approval.json',BASELINE]))
    gaps=[] if tests else ['No actual matching release journey screenshots were retained']
    write_receipt(OUT/'screenshot-verification.json',{'passed':bool(tests) and not pending,'tests':tests,'gaps':gaps,'approval_gaps':[str(len(pending))+' new or changed screenshots require explicit approval'] if pending else [],'screenshot_changes':changes,'gallery':str((folder/'index.html').relative_to(ROOT)),'consumed_inputs':inputs},archive=archive)

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--zip',type=Path,required=True);parser.add_argument('--level',type=int,default=2);parser.add_argument('--review-existing',type=Path);parser.add_argument('--approve-manifest');parser.add_argument('--approved-by',default='')
    args=parser.parse_args();archive=args.zip.resolve()
    if args.approve_manifest:
        if not args.review_existing:parser.error('--review-existing is required for explicit approval')
        folder=args.review_existing.resolve()
        if not folder.is_relative_to((OUT/'screenshots').resolve()):parser.error('review must be a prepared workspace screenshot folder')
        review=read(folder/'review.json');approve(folder,review,args.approve_manifest,args.approved_by,archive)
    else:
        if args.review_existing:parser.error('--review-existing requires an explicit approval digest')
        folder,review=prepare(archive)
    publish(folder,review,archive)
    print(folder/'index.html');print('Review SHA-256: '+sha256(folder/'review.json'))
    return 0 if review['entries'] and all(entry['passed'] for entry in review['entries']) else 1

if __name__=='__main__':raise SystemExit(main())
