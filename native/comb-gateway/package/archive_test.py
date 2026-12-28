import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('archive.py')
SOURCE = '35d42f766b7f45da8bf9458f1c63dc67acfa7124'


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.bundle = self.root / 'bundle space'
        for name in ('bin/comb-gateway', 'lib/a.so.1', 'notices/a', 'libexec/comb-gateway'):
            path = self.bundle / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(name.encode())
        (self.bundle / 'lib/manifest').write_text('a.so.1\n')
        self.archive = self.root / 'bundle.tar.gz'

    def tearDown(self):
        self.tmp.cleanup()

    def run_cli(self, *args, ok=True):
        result = subprocess.run([sys.executable, str(SCRIPT), *map(str, args)], capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result

    def create(self, path):
        return self.run_cli('create', self.bundle, path, '--platform', 'linux-x86_64', '--source', SOURCE)

    def extract(self, archive, dest, sha, platform='linux-x86_64', ok=True):
        return self.run_cli('extract', archive, dest, '--sha256', sha, '--platform', platform, ok=ok)

    def test_reproducible_verified_and_negative_controls(self):
        self.create(self.archive)
        other = self.root / 'other.tar.gz'
        self.create(other)
        self.assertEqual(self.archive.read_bytes(), other.read_bytes())
        sha = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        dest = self.root / 'out'
        self.extract(self.archive, dest, sha)
        self.assertEqual((dest / 'bin/comb-gateway').read_bytes(), b'bin/comb-gateway')
        self.assertEqual((dest / 'bin/comb-gateway').stat().st_mode & 0o777, 0o755)
        self.extract(self.archive, dest, sha, ok=False)
        self.extract(self.archive, self.root / 'wrong', sha, platform='macos-arm64', ok=False)
        self.extract(self.archive, self.root / 'bad-hash', '0' * 64, ok=False)
        self.assertFalse((self.root / 'wrong').exists())
        self.assertFalse((self.root / 'bad-hash').exists())
        corrupted = self.root / 'corrupt.tar.gz'
        corrupted.write_bytes(self.archive.read_bytes()[:30])
        self.extract(corrupted, self.root / 'corrupt', hashlib.sha256(corrupted.read_bytes()).hexdigest(), ok=False)
        self.assertFalse((self.root / 'corrupt').exists())

    def test_rejects_unsafe_entries_and_input_symlinks(self):
        evil = self.root / 'evil.tar.gz'
        with tarfile.open(evil, 'w:gz') as tar:
            info = tarfile.TarInfo('comb-gateway/../escape')
            info.size = 1
            tar.addfile(info, io.BytesIO(b'x'))
        self.extract(evil, self.root / 'unsafe', hashlib.sha256(evil.read_bytes()).hexdigest(), ok=False)
        self.assertFalse((self.root / 'unsafe').exists())
        (self.bundle / 'lib' / 'link.so').symlink_to('a.so.1')
        self.create_failure()

    def test_runtime_manifest_validation(self):
        manifest = self.bundle / 'lib/manifest'
        manifest.unlink()
        self.create_failure()
        manifest.write_text('a.so.1\n')
        (self.bundle / 'lib/a.so.1').unlink()
        self.create_failure()
        (self.bundle / 'lib/a.so.1').write_bytes(b'library')
        (self.bundle / 'lib/extra.so').write_bytes(b'extra')
        self.create_failure()

    def test_mac_manifest_validation(self):
        (self.bundle / 'libexec/comb-gateway').unlink()
        (self.bundle / 'lib/manifest').unlink()
        (self.bundle / 'lib/a.so.1').unlink()
        lib = self.bundle / 'lib/a.dylib'
        lib.write_bytes(b'library')
        files = {p.relative_to(self.bundle).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in self.bundle.rglob('*') if p.is_file()}
        (self.bundle / 'manifest.json').write_text(json.dumps({'files_sha256': files}))
        args = ('create', self.bundle, self.archive, '--platform', 'macos-arm64', '--source', SOURCE)
        self.run_cli(*args)
        self.archive.unlink()
        lib.unlink()
        self.run_cli(*args, ok=False)
        lib.write_bytes(b'library')
        (self.bundle / 'bin/comb-gateway').write_bytes(b'changed')
        self.run_cli(*args, ok=False)

    def create_failure(self):
        self.run_cli('create', self.bundle, self.archive, '--platform', 'linux-x86_64', '--source', SOURCE, ok=False)
        self.assertFalse(self.archive.exists())


if __name__ == '__main__':
    unittest.main()
