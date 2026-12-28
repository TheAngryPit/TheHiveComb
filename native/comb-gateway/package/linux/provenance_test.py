import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import provenance


class ProvenanceTest(unittest.TestCase):
    def test_tracks_binary_hash_and_exact_source_version(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            lib = root / 'library'
            lib.write_bytes(b'example')
            with patch('provenance.subprocess.check_output', return_value='1.2-3ubuntu4\tgnutls28\t1.2-3ubuntu4'):
                data = provenance.write_manifest(root / 'manifest.json', {'libx.so.1': lib}, {'libx.so.1': 'libx1'})
            entry = data['libraries'][0]
            self.assertEqual(entry['sha256'], hashlib.sha256(b'example').hexdigest())
            self.assertEqual((entry['binary_package'], entry['source_package'], entry['source_version']), ('libx1', 'gnutls28', '1.2-3ubuntu4'))
            self.assertEqual(json.loads((root / 'manifest.json').read_text()), data)
            self.assertEqual(data['static_llhttp']['status'], 'source-version-unverified')

    def test_missing_or_malformed_package_metadata_stops_builder(self):
        for invalid in ('', '1.0\t\t', '1.0\tbad/name\t1.0', '1.0\tsource\nname\t1.0'):
            with self.subTest(invalid=invalid), patch('provenance.subprocess.check_output', return_value=invalid):
                with self.assertRaises(ValueError):
                    provenance.query_package('libx1')
        with self.assertRaises(ValueError):
            provenance.query_package('../bad')

    def test_missing_common_text_stops_builder(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, out = root / 'source', root / 'out'
            source.mkdir()
            out.mkdir()
            for name in provenance.COMMON:
                (source / name).write_text(name)
            provenance.copy_common_licenses(out, source)
            self.assertEqual((out / 'LGPL-2.1.txt').read_text(), 'LGPL-2.1')
            (source / 'GPL-3').unlink()
            with self.assertRaises(ValueError):
                provenance.copy_common_licenses(out, source)


if __name__ == '__main__':
    unittest.main()
