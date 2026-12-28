#!/usr/bin/env python3
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

LIBS = {
    '/opt/homebrew/opt/llhttp/lib/libllhttp.9.5.dylib': 'llhttp',
    '/opt/homebrew/opt/libyaml/lib/libyaml-0.2.dylib': 'libyaml',
    '/opt/homebrew/opt/openssl@4/lib/libcrypto.4.dylib': 'openssl@4',
    '/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib': 'sqlite',
    '/opt/homebrew/opt/icu4c@79/lib/libicui18n.79.dylib': 'icu4c@79',
    '/opt/homebrew/opt/icu4c@79/lib/libicuuc.79.dylib': 'icu4c@79',
    '/opt/homebrew/opt/icu4c@79/lib/libicudata.79.dylib': 'icu4c@79',
}
NOTICES = {
    str(Path(__file__).resolve().parents[4] / 'LICENSE'): 'comb-LICENSE',
    '/opt/homebrew/opt/llhttp/LICENSE': 'llhttp-LICENSE',
    '/opt/homebrew/opt/llhttp/LICENSE-MIT': 'llhttp-LICENSE-MIT',
    '/opt/homebrew/opt/libyaml/License': 'libyaml-LICENSE',
    '/opt/homebrew/opt/openssl@4/LICENSE.txt': 'openssl-LICENSE.txt',
    '/opt/homebrew/opt/icu4c@79/LICENSE': 'icu-LICENSE',
    '/opt/homebrew/opt/sqlite/include/sqlite3.h': 'sqlite3.h',
}

def run(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT).strip()

def deps(path):
    return [line.strip().split(' (compatibility version', 1)[0]
            for line in run('otool', '-L', str(path)).splitlines()[1:]]

def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def main():
    if len(sys.argv) != 3:
        raise ValueError('usage: bundle.py VERIFIED_BINARY EMPTY_OUTPUT_DIR')
    src, out = map(Path, sys.argv[1:])
    if not src.is_file() or src.is_symlink() or not out.is_dir() or out.is_symlink() or any(out.iterdir()):
        raise ValueError('input must be a regular non-symlink binary and output an empty non-symlink directory')
    run('codesign', '--verify', '--strict', str(src))
    if run('lipo', '-archs', str(src)) != 'arm64':
        raise ValueError('only thin macOS arm64 inputs are supported')
    direct = set(deps(src))
    expected = set(LIBS) - {'/opt/homebrew/opt/icu4c@79/lib/libicudata.79.dylib'}
    sqlite_system = '/usr/lib/libsqlite3.dylib'
    rewrites = expected.copy()
    if sqlite_system in direct:
        brew = '/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib'
        expected.remove(brew)
        rewrites.remove(brew)
        rewrites.add(sqlite_system)
    system = lambda p: p.startswith('/usr/lib/') or p.startswith('/System/Library/')
    if {p for p in direct if not system(p)} != expected:
        raise ValueError('unsupported executable dependency layout: ' + repr(sorted(direct)))
    names = {Path(p).name for p in LIBS}
    for path in LIBS:
        if run('lipo', '-archs', path) != 'arm64':
            raise ValueError('non-arm64 library: ' + path)
        for dep in deps(path)[1:]:
            if not system(dep) and not (dep.startswith('@loader_path/') and Path(dep).name in names):
                raise ValueError('unsupported library dependency: ' + path + ' -> ' + dep)
    for path in NOTICES:
        if not Path(path).is_file():
            raise ValueError('missing notice: ' + path)
    (out / 'bin').mkdir(); (out / 'lib').mkdir(); (out / 'notices').mkdir()
    binary = out / 'bin/comb-gateway'
    shutil.copyfile(src, binary); binary.chmod(0o755)
    for path in LIBS:
        dest = out / 'lib' / Path(path).name
        shutil.copyfile(path, dest); dest.chmod(0o755)
        run('install_name_tool', '-id', '@loader_path/' + dest.name, str(dest))
        run('codesign', '--force', '--sign', '-', str(dest))
    for path, name in NOTICES.items():
        shutil.copyfile(path, out / 'notices' / name)
    for path in sorted(rewrites):
        run('install_name_tool', '-change', path, '@executable_path/../lib/' + Path(path).name, str(binary))
    run('codesign', '--force', '--sign', '-', str(binary))
    for path in [binary, *(out / 'lib').iterdir()]:
        run('codesign', '--verify', '--strict', str(path))
        references = deps(path) if path == binary else deps(path)[1:]
        for dep in references:
            if not system(dep) and not (dep.startswith('@executable_path/../lib/') if path == binary else dep.startswith('@loader_path/')):
                raise ValueError('unbundled dependency: ' + dep)
    versions = run('otool', '-l', str(binary))
    lines = versions.splitlines()
    minos = next((line.strip().split(None, 1)[1] for line in lines if line.strip().startswith('minos ')), None)
    if not minos:
        raise ValueError('missing LC_BUILD_VERSION minimum')
    manifest = {'scope': 'private synthetic fixtures only; never personal data or existing installation',
                'input_sha256': digest(src), 'architecture': 'arm64', 'minimum_macos': minos,
                'signature': 'ad hoc, no Developer ID or notarization',
                'files_sha256': {str(p.relative_to(out)): digest(p) for p in sorted(out.rglob('*')) if p.is_file()}}
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps(manifest, indent=2))

if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as e:
        print('bundle failed:', e, file=sys.stderr)
        sys.exit(1)
