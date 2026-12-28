import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import tarfile

from rehearse import BASELINES

ROOT = Path(__file__).resolve().parent


def pack(args):
    beta, blood = args.beta.read_bytes(), args.blood.read_bytes()
    if hashlib.sha256(beta).hexdigest() != BASELINES[args.platform]:
        raise ValueError('unexpected beta.7 input')
    if hashlib.sha256(blood).hexdigest() != args.sha256:
        raise ValueError('unexpected private gateway input')
    with tarfile.open(fileobj=io.BytesIO(blood), mode='r:gz') as tar:
        manifest = json.load(tar.extractfile('comb-gateway/archive-manifest.json'))
        if manifest['platform'] != args.platform or manifest['source'] != args.source:
            raise ValueError('unexpected candidate source or platform')
    key = args.beta.with_name('thehivecomb-release.pub').read_text().split()
    pair = {'sha256': args.sha256, 'platform': args.platform, 'source': args.source}
    entries = {
        'README.md': (ROOT / 'KIT.md').read_bytes(),
        'LICENSE': (ROOT.parents[2] / 'LICENSE').read_bytes(),
        'pair.json': (json.dumps(pair, sort_keys=True) + '\n').encode(),
        'beta.7.tar.gz': beta,
        'beta.7.tar.gz.sig': args.beta.with_suffix('.gz.sig').read_bytes(),
        'release.pub': (' '.join(key[:2]) + '\n').encode(),
        'blood.tar.gz': blood,
    }
    for name in ('archive.py', 'rehearse.py', 'lifecycle/identity.mjs', 'lifecycle/identity.test.mjs',
                 'lifecycle/launcher.mjs', 'lifecycle/pins.py', 'lifecycle/rehearse.mjs', 'lifecycle/switch.mjs'):
        entries[name] = (ROOT / name).read_bytes()
    with args.output.open('xb') as raw:
        with gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0, compresslevel=1) as gz:
            with tarfile.open(fileobj=gz, mode='w', format=tarfile.USTAR_FORMAT) as tar:
                for name, content in sorted(entries.items()):
                    entry = tarfile.TarInfo('Comb-lab/' + name)
                    entry.size, entry.mode = len(content), 0o600
                    tar.addfile(entry, io.BytesIO(content))
    print(hashlib.sha256(args.output.read_bytes()).hexdigest(), '  ', args.output.name, sep='')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Bundle an offline, temporary gateway rehearsal')
    parser.add_argument('beta', type=Path)
    parser.add_argument('blood', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--platform', choices=BASELINES, required=True)
    parser.add_argument('--source', required=True)
    parser.add_argument('--sha256', required=True)
    pack(parser.parse_args())
