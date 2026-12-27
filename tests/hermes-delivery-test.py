import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('comb_hermes_delivery', ROOT / 'integrations/hermes/__init__.py')
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)


class DeliveryTest(unittest.TestCase):
    def test_receipt_is_opt_in_truthful_and_revalidated(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / 'sample' / 'SKILL.md'
            path.parent.mkdir()
            body = '---\nname: sample\n---\nDo the safe thing.\n'
            path.write_text(body)
            token = root / 'token'
            token.write_text('token')
            token.chmod(0o600)
            row = {'name': 'sample', 'load_name': 'sample', 'status': 'unique', 'path': path, 'revoked': ''}
            context = types.ModuleType('tools.context')
            context.host_feature_refusal = lambda *_: None
            skills = types.ModuleType('tools.skills_tool')
            skills._skill_catalog = lambda: [row]
            skills._skills_dir = lambda: root / 'skills'
            skills.skill_search_dirs = lambda: ([(1, root)], root / 'skills')
            skills.skill_revocation = types.SimpleNamespace(_has_hub_lock=lambda *_: False)
            skills.locate_skill = lambda *_: (None, path.parent, path)
            skills._safe_frontmatter = lambda **_: {'name': 'sample'}
            skills.skill_matches_platform = skills.skill_matches_environment = skills.skill_matches_apps = lambda *_: True
            tools = types.ModuleType('tools')
            tools.skills_tool = skills
            result = {'status': 'ok', 'action': 'hint', 'why': 'preload', 'skill': 'sample', 'text': 'Preloaded.\n\n' + body}
            class Response:
                status = 200
                def __enter__(self): return self
                def __exit__(self, *args): pass
                def read(self, *_): return json.dumps({'result': result}).encode()
            class Opener:
                def open(self, *args, **kwargs): return Response()
            env = {'THEHIVECOMB_HERMES_PRELOAD': '1',
                   'THEHIVECOMB_HERMES_TRIAL_SHA256': plugin.hashlib.sha256(b'help').hexdigest(), 'THEHIVECOMB_HERMES_MODE': 'rosetta',
                   'THEHIVECOMB_GATEWAY_URL': 'http://127.0.0.1:1234/mcp', 'THEHIVECOMB_TOKEN_FILE': str(token)}
            with patch.dict(sys.modules, {'tools': tools, 'tools.context': context, 'tools.skills_tool': skills,
                                          'tools.cronjob_consent': types.SimpleNamespace(turn_user_request=lambda: 'help')}), \
                 patch.dict(os.environ, env, clear=True), \
                 patch.object(plugin, '_eligible_revisions', return_value={'sample': plugin.hashlib.sha256(body.encode()).hexdigest()}), \
                 patch.object(plugin.urllib.request, 'build_opener', return_value=Opener()):
                def call():
                    return plugin._pre_llm(session_id='s', turn_id='t', user_message='help', is_first_turn=True, platform='cli')
                legacy = call()['context']
                self.assertNotIn('not a skill_view', legacy)
                os.environ['THEHIVECOMB_HERMES_SELECTIVE'] = '1'
                receipt = call()['context']
                self.assertIn('sample', receipt)
                self.assertIn('not a skill_view', receipt)
                self.assertIn('Hermes', receipt)
                self.assertIn(body, receipt)
                self.assertIn('one concise instruction for each applicable step in the requested language', receipt)
                self.assertIn('Preserve who acts, recipients, order and conditions', receipt)
                self.assertIn('Do not invent details, exceptions or extra steps', receipt)
                self.assertNotIn('Preserve who acts', legacy)
                self.assertNotIn('Preloaded.', receipt)
                path.write_text(body + 'changed')
                self.assertIsNone(call())
                path.write_text(body)
                row['revoked'] = 'revoked'
                self.assertIsNone(call())
                row['revoked'] = ''
                skills._safe_frontmatter = lambda **_: {'name': 'sample', 'disable-model-invocation': True}
                self.assertIsNone(call())
                skills._safe_frontmatter = lambda **_: {'name': 'sample'}
                skills.locate_skill = lambda *_: ('refused', None, None)
                self.assertIsNone(call())
                skills.locate_skill = lambda *_: (None, path.parent, path)
                context.host_feature_refusal = lambda *_: 'refused'
                self.assertIsNone(call())


if __name__ == '__main__':
    unittest.main()
