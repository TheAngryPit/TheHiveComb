import argparse
import hashlib
import json
import tarfile
from pathlib import Path, PurePosixPath


def hashes(archive, expected, root):
    with archive.open('rb') as f:
        if hashlib.sha256(f.read()).hexdigest() != expected:
            raise ValueError(f'{root} archive SHA256 mismatch')
        f.seek(0)
        result = {}
        with tarfile.open(fileobj=f, mode='r:gz') as package:
            for member in package:
                if member.isdir():
                    continue
                name = PurePosixPath(member.name).relative_to(root)
                if not member.isfile() or '..' in name.parts or str(name) in result:
                    raise ValueError('unsupported archive entry')
                if root == 'comb-gateway' and str(name) == 'archive-manifest.json':
                    continue
                result[str(name)] = hashlib.sha256(package.extractfile(member).read()).hexdigest()
        return result


parser = argparse.ArgumentParser(description='Pin both private rehearsal runtimes from verified archives.')
parser.add_argument('beta', type=Path)
parser.add_argument('blood', type=Path)
parser.add_argument('output', type=Path)
parser.add_argument('--beta-sha256', required=True)
parser.add_argument('--blood-sha256', required=True)
args = parser.parse_args()
pins = {'beta': hashes(args.beta, args.beta_sha256, 'thehivecomb'),
        'blood': hashes(args.blood, args.blood_sha256, 'comb-gateway')}
with args.output.open('x') as out:
    json.dump(pins, out, sort_keys=True)
