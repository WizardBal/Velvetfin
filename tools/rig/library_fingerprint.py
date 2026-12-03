"""Fingerprint actual fixture bytes, with hard-link reuse and no link traversal."""
import hashlib,os
from pathlib import Path

def fingerprint(directory:Path)->dict:
    directory=Path(directory).resolve();files=[];cache={}
    if not directory.is_dir():raise ValueError('Fixture directory does not exist')
    for folder,children,names in os.walk(directory,followlinks=False):
        for name in children:
            child=Path(folder)/name
            if child.is_symlink() or child.is_junction():raise ValueError('Fixture fingerprint rejects directory links')
        for name in names:
            file=Path(folder)/name;relative=file.relative_to(directory).as_posix()
            if relative=='manifest.json':continue
            if file.is_symlink() or not file.resolve().is_relative_to(directory):raise ValueError('Fixture file escapes its owned tree')
            files.append((relative,file))
    digest=hashlib.sha256()
    for relative,file in sorted(files):
        before=file.stat();key=(before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns)
        value=cache.get(key) if before.st_ino else None
        if value is None:
            item=hashlib.sha256()
            with file.open('rb') as stream:
                for block in iter(lambda:stream.read(1024*1024),b''):item.update(block)
            value=item.digest()
            after=file.stat()
            if (after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns)!=key:raise ValueError('Fixture changed while its bytes were read')
            if before.st_ino:cache[key]=value
        digest.update(relative.encode('utf-8')+b'\0'+value)
    return {'algorithm':'sha256-relative-path-nul-file-sha256-v1','files':len(files),'sha256':digest.hexdigest()}
