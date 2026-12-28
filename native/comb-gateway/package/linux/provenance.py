import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess

PACKAGE = re.compile(r'^[a-z0-9][a-z0-9+.-]*$')
VERSION = re.compile(r'^[A-Za-z0-9.+:~_-]+$')
COMMON = ('GPL-2', 'GPL-3', 'LGPL-2.1', 'LGPL-3')


def query_package(package):
    if not PACKAGE.fullmatch(package):
        raise ValueError('invalid package name')
    output = subprocess.check_output(
        ['dpkg-query', '-W', '-f=${Version}\t${source:Package}\t${source:Version}', package],
        text=True,
    )
    fields = output.strip().split('\t')
    if len(fields) != 3 or not VERSION.fullmatch(fields[0]) or not PACKAGE.fullmatch(fields[1]) or not VERSION.fullmatch(fields[2]):
        raise ValueError(f'incomplete package provenance: {package}')
    return {'binary_package': package, 'binary_version': fields[0], 'source_package': fields[1], 'source_version': fields[2]}


def collect(libraries, owners):
    result = []
    for name in sorted(libraries):
        entry = query_package(owners[name])
        entry.update({'soname': name, 'sha256': hashlib.sha256(libraries[name].read_bytes()).hexdigest()})
        result.append(entry)
    return {'schema': 'thehivecomb-linux-dependencies-v1', 'libraries': result,
            'static_llhttp': {'status': 'source-version-unverified'}}


def write_manifest(path, libraries, owners):
    data = collect(libraries, owners)
    path.write_text(json.dumps(data, indent=2, sort_keys=True) + '\n')
    return data


def copy_common_licenses(destination, root=Path('/usr/share/common-licenses')):
    for name in COMMON:
        source = root / name
        if not source.is_file() or not source.stat().st_size:
            raise ValueError(f'missing common license: {name}')
        shutil.copyfile(source, destination / f'{name}.txt')
