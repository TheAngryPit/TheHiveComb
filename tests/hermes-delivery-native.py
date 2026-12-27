"""Offline native Hermes integration check in a disposable profile."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

NATIVE = Path('/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent')
ROOT = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    os.environ.clear()
    os.environ.update(HOME=tmp, HERMES_HOME=tmp, PATH='/usr/bin:/bin',
                      THEHIVECOMB_HERMES_PRELOAD='1', THEHIVECOMB_HERMES_TRIAL_SHA256=hashlib.sha256(b'help').hexdigest(), THEHIVECOMB_HERMES_SELECTIVE='1',
                      THEHIVECOMB_HERMES_MODE='rosetta', THEHIVECOMB_GATEWAY_URL='http://127.0.0.1:1234/mcp')
    root = Path(tmp)
    skill = root / 'skills' / 'sample' / 'SKILL.md'
    skill.parent.mkdir(parents=True)
    body = '---\nname: sample\ndescription: A local test skill.\n---\nUse the test workflow.\n'
    skill.write_text(body)
    lock = root / 'skills' / '.hub' / 'lock.json'
    lock.parent.mkdir()
    lock.write_text(json.dumps({'version': 1, 'installed': {}}))
    token = root / 'token'
    token.write_text('fixture')
    token.chmod(0o600)
    os.environ['THEHIVECOMB_TOKEN_FILE'] = str(token)
    sys.path.insert(0, str(NATIVE))
    spec = importlib.util.spec_from_file_location('comb_hermes_native', ROOT / 'integrations/hermes/__init__.py')
    plugin = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(plugin)
    class Response:
        status = 200
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def read(self, *_):
            return json.dumps({'result': {'status': 'ok', 'action': 'hint', 'why': 'preload',
                                          'skill': 'sample', 'text': 'Preloaded.\n\n' + body}}).encode()
    class Opener:
        def open(self, request, timeout):
            request_data = json.loads(request.data)
            assert request_data['params']['_meta']['theangryskills/view']['only'] == [['sample', hashlib.sha256(body.encode()).hexdigest()]]
            return Response()
    from agent.subagent_lifecycle import bind_subagent_parent
    from types import SimpleNamespace
    from hermes_cli.plugins import PluginManager
    from tools import skill_revocation
    assert skill_revocation._has_hub_lock(root, skill)
    manager = PluginManager(scope_key=tmp)
    plugin.register(SimpleNamespace(register_hook=lambda name, callback: manager._hooks.setdefault(name, []).append(callback)))
    with bind_subagent_parent(SimpleNamespace(_turn_user_request='help')), \
         patch.object(skill_revocation, 'refresh_in_background'), \
         patch.object(plugin.urllib.request, 'build_opener', return_value=Opener()):
        outputs = manager.invoke_hook('pre_llm_call', session_id='s', turn_id='t', user_message='help', is_first_turn=True, platform='cli')
        output = outputs[0] if outputs else None
        assert output and 'not a skill_view' in output['context'] and body in output['context'], output
        skill.write_text(body + 'changed')
        assert plugin._pre_llm(session_id='s', turn_id='t', user_message='help', is_first_turn=True, platform='cli') is None
print('native Hermes local fixture: passed')
