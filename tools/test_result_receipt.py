"""Record actual unittest outcomes and behavior comments in each executed method."""
from __future__ import annotations
import inspect
import io
from pathlib import Path
import re
import tokenize
import unittest
from release_evidence import ROOT


class ReceiptResult(unittest.TextTestResult):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,**kwargs);self.records=[]
    def record(self,test,passed,skipped=None):
        method=getattr(type(test),test._testMethodName)
        lines,start=inspect.getsourcelines(method);source=''.join(lines)
        # Dedent solely for tokenization. Only actual Python comment tokens in
        # this method count; fixture strings cannot manufacture a declaration.
        import textwrap
        ids=set(re.findall(r'\bVF-\d{4}\b',test.id()))
        for token in tokenize.generate_tokens(io.StringIO(textwrap.dedent(source)).readline):
            if token.type==tokenize.COMMENT and re.match(r'#\s*proves\s*:',token.string,re.I):ids.update(re.findall(r'\bVF-\d{4}\b',token.string))
        path=Path(inspect.getsourcefile(method)).resolve()
        before=path.read_text(encoding='utf-8').splitlines();index=start-2
        while index>=0 and before[index].lstrip().startswith('#'):
            if re.match(r'\s*#\s*proves\s*:',before[index],re.I):ids.update(re.findall(r'\bVF-\d{4}\b',before[index]))
            index-=1
        self.records.append({'name':test.id(),'file':path.relative_to(ROOT).as_posix() if path.is_relative_to(ROOT) else path.name,
                             'line':start,'passed':passed,'skipped':skipped,'behaviours':sorted(ids)})
    def addSuccess(self,test):
        super().addSuccess(test);self.record(test,True)
    def addFailure(self,test,err):
        super().addFailure(test,err);self.record(test,False)
    def addError(self,test,err):
        super().addError(test,err);self.record(test,False)
    def addSkip(self,test,reason):
        super().addSkip(test,reason);self.record(test,False,reason)
