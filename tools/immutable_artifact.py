"""Publish a complete artifact without replacing an existing version."""

import hashlib
import os
from pathlib import Path
import shutil
import tempfile


def _digest(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.digest()


def publish_immutable(source, destination):
    """Publish once, or accept an existing destination with identical bytes.

    The temporary copy and final path share a directory. Windows rename and
    POSIX hard-link creation both publish atomically without replacing a file.
    """
    source, destination = Path(source), Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=f'.{destination.name}.', suffix='.tmp',
                                     dir=destination.parent)
    temporary = Path(temporary)
    try:
        with os.fdopen(fd, 'wb') as output, source.open('rb') as input_file:
            shutil.copyfileobj(input_file, output)
        try:
            if os.name == 'nt':
                os.rename(temporary, destination)
            else:
                os.link(temporary, destination)
        except FileExistsError:
            if not destination.is_file() or _digest(temporary) != _digest(destination):
                raise FileExistsError(
                    f'{destination} already exists with different content; '
                    'use a new version for a changed deliverable'
                ) from None
    finally:
        temporary.unlink(missing_ok=True)
