#!/usr/bin/env python3
import os
import pathlib
import re
import shutil
import subprocess
import sys

from provenance import copy_common_licenses, write_manifest

if len(sys.argv) != 3:
    raise SystemExit('usage: build.py VERIFIED_BINARY EMPTY_OUTPUT_DIRECTORY')
binary = pathlib.Path(sys.argv[1]).resolve(strict=True)
out = pathlib.Path(sys.argv[2]).resolve(strict=True)
if not binary.is_file() or not out.is_dir() or any(out.iterdir()):
    raise SystemExit('Expected a regular binary and an empty output directory')
header = subprocess.check_output(['readelf', '-h', str(binary)], text=True)
if 'ELF64' not in header or 'Advanced Micro Devices X86-64' not in header:
    raise SystemExit('Expected an ELF64 x86-64 binary')
listing = subprocess.check_output(['ldd', str(binary)], text=True)
if 'not found' in listing:
    raise SystemExit('Unresolved build-host dependency')
host = {'libc.so.6', 'libm.so.6', 'libresolv.so.2', 'libdl.so.2', 'libpthread.so.0', 'librt.so.1'}
libs = {}
for line in listing.splitlines():
    match = re.match(r'\s*(\S+) => (\S+) \(0x[0-9a-f]+\)', line)
    if match:
        name, path = match.groups()
        if name not in host:
            libs[name] = pathlib.Path(path).resolve(strict=True)
if not libs or 'libllhttp.so' in libs:
    raise SystemExit('Unexpected dependency closure')
owners = {}
notices = {'comb-LICENSE': pathlib.Path(__file__).resolve().parents[4] / 'LICENSE', 'node-llhttp-static': pathlib.Path(os.environ['LLHTTP_COPYRIGHT'])}
if not notices['comb-LICENSE'].is_file():
    raise SystemExit('Missing Comb license')
for name, path in libs.items():
    query = subprocess.run(['dpkg-query', '-S', str(path)], capture_output=True, text=True)
    if query.returncode and str(path).startswith('/usr/lib/'):
        query = subprocess.run(['dpkg-query', '-S', str(path)[4:]], capture_output=True, text=True)
    if query.returncode:
        raise SystemExit(f'No Debian package owner for {name}: {path}')
    package = query.stdout.split(': ', 1)[0].split(':', 1)[0]
    notice = pathlib.Path('/usr/share/doc') / package / 'copyright'
    if not notice.is_file():
        raise SystemExit(f'Missing copyright notice for {package}')
    notices[package] = notice
    owners[name] = package
for d in ('bin', 'lib', 'libexec', 'notices'):
    (out / d).mkdir()
shutil.copyfile(binary, out / 'libexec/comb-gateway')
os.chmod(out / 'libexec/comb-gateway', 0o755)
for name, path in libs.items():
    shutil.copyfile(path, out / 'lib' / name)
for name, path in notices.items():
    shutil.copyfile(path, out / 'notices' / (name + '.txt'))
copy_common_licenses(out / 'notices')
write_manifest(out / 'notices/dependency-provenance.json', libs, owners)
(out / 'lib/manifest').write_text(''.join(name + '\n' for name in sorted(libs)))
shutil.copyfile(pathlib.Path(__file__).with_name('launcher.sh'), out / 'bin/comb-gateway')
os.chmod(out / 'bin/comb-gateway', 0o755)
print(f'Packaged {len(libs)} libraries and {len(notices)} notices')
