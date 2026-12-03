"""Run retained Python tool code while reading the actual owned workspace data.

Only workspace tool-module imports are isolated. Standard-library, installed
dependencies, subprocess arguments, working directory and exits stay native.
Explicit file reads (for example artifact-check gate mirrors) remain data reads
and retain their own copied-input hashes; this does not claim to freeze them.
"""
from __future__ import annotations
import argparse,hashlib,importlib.abc,importlib.machinery,importlib.util,json,os,runpy,sys
from pathlib import Path

def digest(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()

class FrozenTools(importlib.abc.MetaPathFinder):
    def __init__(self,bundle,workspace):
        self.bundle=Path(bundle).resolve();self.workspace=Path(workspace).resolve();self.tools=self.bundle/'tools';self.live=self.workspace/'tools'
        if not self.tools.is_dir() or not self.bundle.is_relative_to(self.workspace/'.test-results/rig-inputs'):raise ValueError('Frozen Python bundle must be retained inside its actual workspace')
        self.modules={path.stem:path for folder in [self.tools,self.tools/'rig'] for path in folder.glob('*.py') if path.stem not in sys.stdlib_module_names}
    def find_spec(self,fullname,path=None,target=None):
        if fullname.split('.')[0] in sys.stdlib_module_names:return None
        if fullname=='rig' and (self.tools/'rig/rig.py').is_file():return importlib.util.spec_from_file_location(fullname,self.tools/'rig/rig.py',submodule_search_locations=[str(self.tools/'rig')])
        package=self.tools/fullname.replace('.','/')
        if package.is_dir():
            package=package.resolve()
            if not package.is_relative_to(self.tools):raise ImportError('Frozen Python package escaped retained tools: '+fullname)
            initializer=package/'__init__.py'
            if initializer.is_file():return importlib.util.spec_from_file_location(fullname,initializer,submodule_search_locations=[str(package)])
            spec=importlib.machinery.ModuleSpec(fullname,loader=None,is_package=True);spec.submodule_search_locations=[str(package)];return spec
        candidate=self.tools/(fullname.replace('.','/')+'.py') if '.' in fullname else self.modules.get(fullname)
        if candidate and Path(candidate).is_file():
            candidate=Path(candidate).resolve()
            if not candidate.is_relative_to(self.tools):raise ImportError('Frozen Python module escaped retained tools: '+fullname)
            return importlib.util.spec_from_file_location(fullname,candidate)
        live_candidates=[self.live/fullname.replace('.','/')]
        if '.' not in fullname:live_candidates.append(self.live/'rig'/fullname)
        if any(candidate.is_dir() or candidate.with_suffix('.py').is_file() for candidate in live_candidates):raise ImportError('Frozen Python import closure omitted owned module: '+fullname)
        found=importlib.machinery.PathFinder.find_spec(fullname,path)
        if found and found.origin and found.origin not in ['built-in','frozen']:
            origin=Path(found.origin).resolve()
            if origin.is_relative_to(self.live) and not origin.is_relative_to(self.tools):raise ImportError('Frozen Python import closure omitted owned module: '+fullname)
        if found and any(Path(location).resolve().is_relative_to(self.live) for location in found.submodule_search_locations or []):raise ImportError('Frozen Python import closure omitted owned module: '+fullname)
        return None
    def evidence(self,scripts=()):
        imported={};live=[]
        for name,module in list(sys.modules.items()):
            for location in getattr(module,'__path__',()):
                path=Path(location).resolve()
                if path.is_relative_to(self.live) and not path.is_relative_to(self.tools):live.append({'module':name,'path':str(path)})
            file=getattr(module,'__file__',None)
            if not file:continue
            path=Path(file).resolve()
            if path.suffix=='.pyc' and path.parent.name=='__pycache__':
                try:path=Path(importlib.util.source_from_cache(str(path))).resolve()
                except ValueError:pass
            if path.is_relative_to(self.tools) and path.is_file():imported[path.relative_to(self.workspace).as_posix()]=digest(path)
            elif path.is_relative_to(self.live):live.append({'module':name,'path':str(path)})
        return {'schema':'frozen-python-imports/v1','workspaceRoot':str(self.workspace),'bundle':str(self.bundle),'imports':imported,'executedScripts':{Path(path).resolve().relative_to(self.workspace).as_posix():digest(path) for path in scripts},'liveWorkspaceImports':live,'scope':'Python module imports only; explicit actual-workspace data/gate reads retain their separate copiedInputs hashes.'}

def install(bundle,workspace=None):
    root=Path(workspace or os.environ.get('VELVETFIN_WORKSPACE_ROOT','')).resolve();guard=FrozenTools(bundle,root)
    existing=guard.evidence()
    if existing['liveWorkspaceImports']:raise ImportError('Live workspace tool module was loaded before frozen bootstrap: '+str(existing['liveWorkspaceImports']))
    sys.meta_path.insert(0,guard);sys.path[:0]=[str(guard.tools/'rig'),str(guard.tools)]
    return guard

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--bundle',type=Path,required=True);parser.add_argument('--script',type=Path,required=True);parser.add_argument('--imports-output',type=Path,required=True);parser.add_argument('arguments',nargs=argparse.REMAINDER);args=parser.parse_args()
    guard=install(args.bundle);script=args.script.resolve()
    if not script.is_relative_to(guard.tools) or script.suffix!='.py':raise ValueError('Executed Python script must be in the retained tool bundle')
    sys.argv=[str(script),*(args.arguments[1:] if args.arguments[:1]==['--'] else args.arguments)]
    try:runpy.run_path(str(script),run_name='__main__')
    finally:
        proof=guard.evidence([script]);args.imports_output.parent.mkdir(parents=True,exist_ok=True);args.imports_output.write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8')
        if proof['liveWorkspaceImports']:raise RuntimeError('Actual native Python runner imported live workspace tools')

if __name__=='__main__':main()
