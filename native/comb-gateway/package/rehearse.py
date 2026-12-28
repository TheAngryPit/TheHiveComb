import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent
KEY = 'SHA256:g8m2krEKjjPXM2ZLpgm8xq80+7YwGG/xWWo+2WiUuM4'
BASELINES = {
    'macos-arm64': '3f684c4dbb32afb339959890dbc17fd6f39264398b81c84c663acb7e0fd84e1d',
    'linux-x86_64': '1286f5e80effa9b33f2519887f2810c22f7f6d40f279f55a329c36726834e784',
}


def check_host(target):
    system = platform.system(), platform.machine().lower()
    if target == 'macos-arm64' and system == ('Darwin', 'arm64'):
        return
    if target == 'linux-x86_64' and system == ('Linux', 'x86_64'):
        return
    raise ValueError('wrong platform for this kit')


def unpack_beta(src, root):
    with tarfile.open(src, 'r:gz') as tar:
        for item in tar:
            path = PurePosixPath(item.name)
            if not path.parts or path.parts[0] != 'thehivecomb' or '..' in path.parts:
                raise ValueError('unexpected beta path')
            if item.isdir():
                continue
            if not item.isfile():
                raise ValueError('unexpected beta entry')
            target = root / path
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with target.open('xb') as f:
                f.write(tar.extractfile(item).read())
            target.chmod(0o700 if item.mode & 0o111 else 0o600)


def rehearse(tmp):
    env = dict(HOME=str(tmp), TMPDIR=str(tmp), PATH=os.environ['PATH'], LANG='C')
    def run(*args, stdin=None):
        return subprocess.run(args, stdin=stdin, capture_output=True, text=True,
                              env=env, cwd=tmp, check=True).stdout.strip()

    pair = json.loads((ROOT / 'pair.json').read_text())
    target = pair['platform']
    check_host(target)
    node = list(map(int, run('node', '-p', 'process.versions.node').split('.')))
    if node[0] != 26 or node < [26, 15, 1]:
        raise ValueError('use Node 26.15.1 or a newer 26.x patch for the beta.7 CLI')
    beta, blood = ROOT / 'beta.7.tar.gz', ROOT / 'blood.tar.gz'
    for path, checksum in [(beta, BASELINES[target]), (blood, pair['sha256'])]:
        if hashlib.sha256(path.read_bytes()).hexdigest() != checksum:
            raise ValueError(f'checksum mismatch for {path.name}')
    key = ROOT / 'release.pub'
    if run('ssh-keygen', '-lf', key).split()[1] != KEY:
        raise ValueError('unexpected public release key')
    signers = tmp / 'allowed_signers'
    signers.write_text('thehivecomb ' + key.read_text().strip() + '\n')
    with beta.open('rb') as signed:
        run('ssh-keygen', '-Y', 'verify', '-f', signers, '-I', 'thehivecomb',
            '-n', 'thehivecomb-release', '-s', ROOT / 'beta.7.tar.gz.sig', stdin=signed)
    with tarfile.open(blood, 'r:gz') as tar:
        manifest = json.load(tar.extractfile('comb-gateway/archive-manifest.json'))
        if manifest['source'] != pair['source'] or manifest['platform'] != target:
            raise ValueError('private runtime identity mismatch')
    pins, runtime = tmp / 'pins.json', tmp / 'Blood gateway'
    flow = ROOT / 'lifecycle'
    run(sys.executable, '-IB', flow / 'pins.py', beta, blood, pins, '--beta-sha256',
        BASELINES[target], '--blood-sha256', pair['sha256'])
    unpack_beta(beta, tmp)
    run(sys.executable, '-IB', ROOT / 'archive.py', 'extract', blood, runtime, '--sha256', pair['sha256'])
    run('node', flow / 'identity.test.mjs')
    result = json.loads(run('node', flow / 'rehearse.mjs', tmp / 'thehivecomb', runtime, pins))
    if result.get('status') != 'pass' or list(tmp.glob('comb-switch-*')):
        raise ValueError('incomplete lifecycle rehearsal')
    return dict(result, platform=target, release='0.1.0-beta.7', signature='beta only',
                source=pair['source'], archive=pair['sha256'])


def main():
    if sys.version_info < (3, 11) or len(sys.argv) != 1:
        raise SystemExit('run python3 -IB rehearse.py with Python 3.11+ and no arguments')
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='comb-verify-') as base:
        root = Path(base).resolve()
        result = rehearse(root)
    if root.exists():
        raise ValueError('temporary directory retained')
    print(json.dumps(dict(result, cleaned=True)))


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as e:
        print('verification failed:', Path(e.cmd[0]).name, 'exit', e.returncode, file=sys.stderr)
        if e.stderr:
            print(e.stderr[-1024:], file=sys.stderr)
        sys.exit(1)
    except (OSError, ValueError, KeyError, tarfile.TarError, EOFError) as e:
        sys.exit(str(e))
