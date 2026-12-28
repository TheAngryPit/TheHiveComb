"""Create the standalone direct-install updater from the compiled modules."""
from pathlib import Path
import gzip
import io
import json
import tarfile
import sys

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'package.json').read_text())['version']
files = {'LICENSE': (root / 'LICENSE').read_bytes(),
         'README.md': (root / 'docs/managed-updates.md').read_bytes(),
         'package.json': json.dumps(dict(name='thehivecomb-updater', private=True, type='module', version=version)).encode()}
for module in ['version', 'update', 'update-stage', 'update-switch', 'update-channel',
               'update-launch', 'update-managed', 'update-probe']:
    name = 'dist/src/' + module + '.js'
    files[name] = (root / name).read_bytes()
output = Path(sys.argv[1]) / f'thehivecomb-updater-{version}.tar.gz'
with output.open('xb') as raw, gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0) as stream:
    with tarfile.open(fileobj=stream, mode='w|') as archive:
        for name, data in sorted(files.items()):
            entry = tarfile.TarInfo('thehivecomb-updater/' + name)
            entry.mode, entry.size = 0o644, len(data)
            archive.addfile(entry, io.BytesIO(data))
with tarfile.open(output) as archive:
    assert {item.name.split('/',1)[1]:archive.extractfile(item).read() for item in archive} == files
print(output.name)
