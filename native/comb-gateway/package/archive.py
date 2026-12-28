#!/usr/bin/env python3
"""Create and verify private, reproducible gateway runtime archives."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import platform as host_platform
import re
import shutil
import sys
import tarfile

ROOT = 'comb-gateway'
HEX = re.compile(r'^[0-9a-f]{64}$')
SOURCE = re.compile(r'^[0-9a-f]{40}$')
PLATFORMS = ('macos-arm64', 'linux-x86_64')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def allowed(name, platform):
    parts = name.split('/')
    if name == 'bin/comb-gateway':
        return True
    if platform == 'linux-x86_64' and name == 'libexec/comb-gateway':
        return True
    if platform == 'macos-arm64' and name == 'manifest.json':
        return True
    if len(parts) != 2 or not re.fullmatch(r'[A-Za-z0-9_+.-]+', parts[1]):
        return False
    if parts[0] == 'notices':
        return True
    if parts[0] == 'lib':
        return (platform == 'macos-arm64' and parts[1].endswith('.dylib') or
                platform == 'linux-x86_64' and (parts[1] == 'manifest' or '.so' in parts[1]))
    return False


def required(files, platform):
    need = {'bin/comb-gateway'}
    if platform == 'linux-x86_64':
        need.add('libexec/comb-gateway')
    if platform == 'macos-arm64':
        need.add('manifest.json')
    if not need <= files or not any(p.startswith('lib/') for p in files) or not any(p.startswith('notices/') for p in files):
        raise ValueError('runtime is missing required files')


def validate_runtime(files, platform):
    required(set(files), platform)
    if platform == 'linux-x86_64':
        if 'lib/manifest' not in files:
            raise ValueError('missing Linux library manifest')
        names = files['lib/manifest'].decode('utf-8').splitlines()
        libraries = {name[4:] for name in files if name.startswith('lib/') and name != 'lib/manifest'}
        if not names or len(names) != len(set(names)) or set(names) != libraries:
            raise ValueError('Linux library manifest mismatch')
    else:
        manifest = json.loads(files['manifest.json'])
        hashes = manifest['files_sha256']
        payload = set(files) - {'manifest.json'}
        if not isinstance(hashes, dict) or set(hashes) != payload or any(
                hashes[name] != digest(files[name]) for name in payload):
            raise ValueError('macOS runtime manifest mismatch')


def create(bundle, output, platform, source):
    if not SOURCE.fullmatch(source):
        raise ValueError('source must be a full lowercase 40-character commit SHA')
    files = {}
    for path in sorted(bundle.rglob('*')):
        relative = path.relative_to(bundle).as_posix()
        if path.is_symlink():
            raise ValueError('symlinks are not allowed: ' + relative)
        if path.is_dir():
            if relative not in ('bin', 'lib', 'libexec', 'notices'):
                raise ValueError('unexpected directory: ' + relative)
            continue
        if not path.is_file() or not allowed(relative, platform):
            raise ValueError('unexpected runtime entry: ' + relative)
        files[relative] = path.read_bytes()
    validate_runtime(files, platform)
    manifest = {'format': 1, 'platform': platform, 'source': source,
                'files_sha256': {name: digest(data) for name, data in sorted(files.items())}}
    entries = {'archive-manifest.json': (json.dumps(manifest, sort_keys=True, separators=(',', ':')) + '\n').encode(), **files}
    with output.open('xb') as raw:
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as tar:
                for name, data in sorted(entries.items()):
                    info = tarfile.TarInfo(ROOT + '/' + name)
                    info.size = len(data)
                    info.mode = 0o755 if name in ('bin/comb-gateway', 'libexec/comb-gateway') else 0o644
                    info.mtime = info.uid = info.gid = 0
                    info.uname = info.gname = ''
                    tar.addfile(info, io.BytesIO(data))
    print(digest(output.read_bytes()), output)


def host_target():
    system, machine = host_platform.system(), host_platform.machine().lower()
    target = {('Darwin', 'arm64'): 'macos-arm64', ('Linux', 'x86_64'): 'linux-x86_64'}.get((system, machine))
    if not target:
        raise ValueError('unsupported host; specify --platform for cross-platform staging')
    return target


def extract(archive, destination, expected, target):
    if not HEX.fullmatch(expected):
        raise ValueError('expected SHA256 must be 64 lowercase hex characters')
    data = archive.read_bytes()
    if digest(data) != expected:
        raise ValueError('archive SHA256 mismatch')
    entries = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tar:
        for item in tar:
            prefix = ROOT + '/'
            if not item.isfile() or not item.name.startswith(prefix):
                raise ValueError('unsafe archive entry: ' + item.name)
            name = item.name[len(prefix):]
            if name in entries or str(PurePosixPath(name)) != name or name.startswith('/') or '..' in name.split('/'):
                raise ValueError('unsafe or duplicate archive entry: ' + item.name)
            entries[name] = tar.extractfile(item).read()
    manifest = json.loads(entries.pop('archive-manifest.json'))
    if set(manifest) != {'format', 'platform', 'source', 'files_sha256'} or manifest['format'] != 1:
        raise ValueError('invalid archive manifest')
    if manifest['platform'] != target:
        raise ValueError('archive platform does not match target')
    if not isinstance(manifest['source'], str) or not SOURCE.fullmatch(manifest['source']):
        raise ValueError('invalid source identity')
    hashes = manifest['files_sha256']
    if not isinstance(hashes, dict) or set(hashes) != set(entries):
        raise ValueError('archive file list mismatch')
    validate_runtime(entries, target)
    for name, content in entries.items():
        if not allowed(name, target) or hashes[name] != digest(content):
            raise ValueError('invalid runtime file or hash: ' + name)
    destination.mkdir()
    try:
        for name, content in entries.items():
            path = destination / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
            path.chmod(0o755 if name in ('bin/comb-gateway', 'libexec/comb-gateway') else 0o644)
    except BaseException:
        shutil.rmtree(destination)
        raise
    print('verified', target, manifest['source'], destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    pack = commands.add_parser('create')
    pack.add_argument('bundle', type=Path)
    pack.add_argument('archive', type=Path)
    pack.add_argument('--platform', choices=PLATFORMS, required=True)
    pack.add_argument('--source', required=True)
    unpack = commands.add_parser('extract')
    unpack.add_argument('archive', type=Path)
    unpack.add_argument('destination', type=Path)
    unpack.add_argument('--sha256', required=True)
    unpack.add_argument('--platform', choices=PLATFORMS, help='explicit target for cross-platform staging')
    args = parser.parse_args()
    try:
        if args.command == 'create':
            create(args.bundle, args.archive, args.platform, args.source)
        else:
            extract(args.archive, args.destination, args.sha256, args.platform or host_target())
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError, EOFError) as exc:
        print('error:', exc, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
