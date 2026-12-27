"""Offline synthetic host catalog regression. Run with Python 3.9+."""
import json
import unittest

import probe


class CatalogTest(unittest.TestCase):
    def test_catalog_observations(self):
        good = {'exit': 0, 'stdout': json.dumps({'skills': []})}
        codex = {'stdout': json.dumps({'id': 2, 'result': {'data': [{'skills': []}]}})}
        claude = {'exit': 0, 'stdout': json.dumps({'type': 'control_response', 'response': {'subtype': 'success', 'request_id': 'init', 'response': {'commands': []}}})}
        cases = [
            ('codex', codex, True), ('hermes', good, True), ('openclaw', good, True), ('claude', claude, True),
            ('codex', {'stdout': ''}, False),
            ('codex', {'stdout': '{'}, False),
            ('codex', {'stdout': json.dumps({'id': 2, 'error': {'message': 'failed'}})}, False),
            ('codex', {'stdout': json.dumps({'id': 2, 'result': {'data': [{'skills': [], 'errors': ['failed']}]}})}, False),
            ('claude', {'exit': 0, 'stdout': json.dumps({'type': 'control_response', 'response': {'subtype': 'error', 'request_id': 'init', 'response': {'commands': []}}})}, False),
            ('claude', {'exit': 0, 'stdout': ''}, False),
            ('claude', {'exit': 1, 'stdout': claude['stdout']}, False),
            ('hermes', {'exit': 1, 'stdout': good['stdout']}, False),
            ('hermes', {'error': 'timeout'}, False),
            ('openclaw', {'exit': 0, 'stdout': '{'}, False),
            ('openclaw', {'exit': 0, 'stdout': '{}'}, False),
            ('openclaw', {'exit': 0, 'stdout': json.dumps({'skills': [], 'partial': True})}, False),
            ('openclaw', {'exit': 0, 'stdout': json.dumps({'skills': [{}]})}, False),
        ]
        for host, result, valid in cases:
            with self.subTest(host=host, result=result):
                try:
                    rows = probe.catalog_rows(host, result)
                except (ValueError, KeyError, TypeError):
                    if valid: self.fail('valid empty catalog rejected')
                else:
                    self.assertTrue(valid, 'invalid catalog accepted as visibility evidence')
                    self.assertEqual(rows, [])


if __name__ == '__main__':
    unittest.main()
