"""Run rejection checks on copies of a trusted, platform-matched private kit."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tarfile
import tempfile


def unpack(archive, checksum, dest):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != checksum:
        raise ValueError('untrusted test kit')
    with tarfile.open(archive, 'r:gz') as tar:
        for entry in tar:
            parts = PurePosixPath(entry.name).parts
            if not entry.isfile() or parts[:1] != ('Comb-lab',) or '..' in parts:
                raise ValueError('unexpected kit entry')
            target = dest.joinpath(*parts)
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with target.open('xb') as f:
                f.write(tar.extractfile(entry).read())
    return dest / 'Comb-lab'


def exercise(kit, temp):
    pair = json.loads((kit / 'pair.json').read_bytes())
    other = 'linux-x86_64' if pair['platform'] == 'macos-arm64' else 'macos-arm64'
    env = {'HOME': str(temp), 'TMPDIR': str(temp), 'LANG': 'C', 'PATH': os.environ['PATH']}

    def reject(name, change, reason):
        file = kit / name
        original = file.read_bytes()
        try:
            file.write_bytes(change(original))
            result = subprocess.run([sys.executable, '-IB', kit / 'rehearse.py'],
                                    env=env, cwd=temp, text=True, capture_output=True, timeout=15)
            if result.returncode != 1 or result.stdout or reason not in result.stderr:
                raise RuntimeError('unexpected rejection for ' + name + ': ' + result.stderr[:240])
            if list(temp.iterdir()):
                raise RuntimeError('test profile was left behind')
            print('PASS', name, reason)
        finally:
            file.write_bytes(original)

    for archive in ('beta.7.tar.gz', 'blood.tar.gz'):
        reject(archive, lambda b: b[:-1], 'checksum mismatch for ' + archive)
    reject('pair.json', lambda _: json.dumps(dict(pair, platform=other)).encode(), 'wrong platform')
    reject('pair.json', lambda _: json.dumps(dict(pair, source='0' * 40)).encode(), 'runtime identity mismatch')
    reject('beta.7.tar.gz.sig', lambda _: b'invalid\n', 'verification failed: ssh-keygen')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--sha256', required=True)
    args = parser.parse_args()
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='comb-rejections-') as scratch:
        root = Path(scratch).resolve()
        kit = unpack(args.archive, args.sha256, root)
        temp = root / 'disposable home'
        temp.mkdir(mode=0o700)
        exercise(kit, temp)


if __name__ == '__main__':
    main()
