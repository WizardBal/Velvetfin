"""Clone fixture hardlinks into bounded run-local pools without linking the cache."""
import os,shutil,stat
from pathlib import Path

def clone_fixture(source:Path,destination:Path,link_cap=900):
    source=Path(source).resolve(strict=True);destination=Path(destination).resolve()
    if type(link_cap) is not int or not 2<=link_cap<=900:raise ValueError('Clone-local link cap must be an integer from2to900')
    if destination.exists() or source==destination or source.is_relative_to(destination) or destination.is_relative_to(source):raise ValueError('Fixture clone destination must be new and separate from its cache')
    for folder,children,_ in os.walk(source,followlinks=False):
        if any((Path(folder)/child).is_symlink() or (Path(folder)/child).is_junction() for child in children):raise ValueError('Fixture clone rejects directory links')
    pools={};sources={};counts={'hardlinked':0,'copied':0,'independentMutableCopies':0}
    def copy(origin_name,target_name):
        origin,target=Path(origin_name),Path(target_name)
        if origin.is_symlink() or not origin.resolve().is_relative_to(source):raise ValueError('Fixture file escapes source cache')
        before=origin.stat();key=(before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns)
        if key not in sources:sources[key]={'path':str(origin),'before':before.st_nlink}
        mutable=origin.suffix.lower() in ['.nfo','.json'] or origin.name.lower()=='logo.png'
        pool=pools.setdefault(key,[]);shard=pool[-1] if pool and pool[-1]['links']<link_cap else None
        if not mutable and shard:
            try:os.link(shard['path'],target);shard['links']+=1;counts['hardlinked']+=1;return str(target)
            except OSError:pass
        shutil.copy2(origin,target);counts['copied']+=1
        if os.path.samefile(origin,target):raise ValueError('A cloned file aliases its shared source cache')
        if mutable:target.chmod(target.stat().st_mode|stat.S_IWRITE);counts['independentMutableCopies']+=1
        else:pool.append({'path':str(target),'links':1})
        return str(target)
    shutil.copytree(source,destination,copy_function=copy)
    source_counts=[{**row,'after':Path(row['path']).stat().st_nlink} for row in sources.values()]
    clone_counts=[{**row,'actualLinks':Path(row['path']).stat().st_nlink} for pool in pools.values() for row in pool]
    if any(row['before']!=row['after'] for row in source_counts):raise ValueError('Cloning changed a shared cache hardlink count')
    if any(row['actualLinks']!=row['links'] or row['actualLinks']>link_cap for row in clone_counts):raise ValueError('Clone-local shard link counts are not exact or exceed the cap')
    return {**counts,'sourceLinksUnchanged':True,'cloneLocalLinkCap':link_cap,'sourceLinkCounts':source_counts,'cloneLinkCounts':clone_counts,'localShards':len(clone_counts)}
