"""Rotate completed release snapshots under the deployment lock."""
import os
import re
import stat
import sys
from pathlib import Path

NAME = re.compile(r'before-v[0-9]+\.[0-9]+\.[0-9]+-([0-9]{8}T[0-9]{6}Z)-[0-9]+\.(dump|pg17\.tar\.gz)')
KEEP = 7


def rotate(directory):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError('Expected a real backup directory')
    snapshots = []
    for path in directory.iterdir():
        match = NAME.fullmatch(path.name)
        if not match:
            continue
        meta = path.lstat()
        if not stat.S_ISREG(meta.st_mode) or meta.st_nlink != 1:
            continue
        # The deployer renames .partial files only on successful completion.
        # Ignore empty files and unexpected formats, including in the keep count.
        magic = b'PGDMP' if match[2] == 'dump' else b'\x1f\x8b'
        with path.open('rb') as stream:
            if stream.read(len(magic)) != magic:
                continue
        snapshots.append((match[1], meta.st_mtime_ns, path, meta))
    snapshots.sort(reverse=True)
    total = sum(entry[3].st_size for entry in snapshots[KEEP:])
    print(f'Release backups: found={len(snapshots)} keeping={min(KEEP,len(snapshots))} expiring={len(snapshots[KEEP:])}', flush=True)
    for _, _, path, original in snapshots[KEEP:]:
        if not os.path.samestat(original, path.lstat()):
            raise RuntimeError('Backup changed during rotation')
        path.unlink()
    print(f'Expired release backup bytes: {total}')


if __name__ == '__main__':
    rotate(Path(sys.argv[1]))
