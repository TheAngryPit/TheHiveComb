"""Exercise the distributed Hermes hook against a loopback gateway with a synthetic host API."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import types

plugin_path, root_arg, url, token_path = sys.argv[1:]
root = Path(root_arg)
spec = importlib.util.spec_from_file_location('comb_hermes_under_test', plugin_path)
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)

def meta(content):
    fields = {}
    for line in content.splitlines()[1:]:
        if line == '---':
            break
        if ':' in line:
            key, value = line.split(':', 1)
            fields[key] = value.strip() == 'true' if key == 'disable-model-invocation' else value.strip()
    return fields

def catalog(*args, **kwargs):
    result = []
    for path in sorted(root.glob('*/SKILL.md')):
        name = meta(path.read_text(encoding='utf8')).get('name')
        result.append({'name': name, 'load_name': name, 'status': 'unique', 'path': path, 'revoked': ''})
    return result

tools = types.ModuleType('tools')
context = types.ModuleType('tools.context')
skills = types.ModuleType('tools.skills_tool')
consent = types.ModuleType('tools.cronjob_consent')
context.host_feature_refusal = lambda *_: None
skills._skill_catalog = catalog
skills.skill_search_dirs = lambda: ([(1, root)], root)
skills._skills_dir = lambda: root
skills._safe_frontmatter = lambda **kw: meta(kw['content'])
skills.skill_matches_platform = lambda *_: True
skills.skill_matches_environment = lambda *_: True
skills.skill_matches_apps = lambda *_: True
skills._is_skill_support_path = lambda path: 'templates' in path.parts
skills._is_package_owned_markdown = lambda *_: False
skills.skill_revocation = types.SimpleNamespace(load_refusal=lambda *_: '')
skills.locate_skill = lambda name, *_: next(((None, None, r['path']) for r in catalog() if r['name'] == name), ('missing', None, None))
tools.skills_tool = skills
sys.modules.update({'tools': tools, 'tools.context': context, 'tools.skills_tool': skills, 'tools.cronjob_consent': consent})

message = 'Please review the support tickets'
consent.turn_user_request = lambda: message
os.environ.update(THEHIVECOMB_HERMES_PRELOAD='1', THEHIVECOMB_HERMES_MODE='rosetta',
                  THEHIVECOMB_HERMES_SELECTIVE='1', THEHIVECOMB_GATEWAY_URL=url,
                  THEHIVECOMB_TOKEN_FILE=token_path,
                  THEHIVECOMB_HERMES_TRIAL_SHA256=hashlib.sha256(message.encode()).hexdigest())

def call(**kwargs):
    args = dict(session_id='synthetic-session', turn_id='synthetic-turn', user_message=message,
                is_first_turn=True, platform='cli')
    args.update(kwargs)
    return plugin._pre_llm(**args)

# Exercise actual local Hermes plugin reads against the synthetic catalog.
original = (root / 'issue-triage' / 'SKILL.md').read_text(encoding='utf8')
assert plugin._native_skill('issue-triage') == original
assert plugin._native_skill('deploy') is None
assert plugin._native_skill('unknown') is None
assert plugin._native_skill('../issue-triage') is None
assert plugin._native_skill('long-procedure') == (root / 'long-procedure' / 'SKILL.md').read_text(encoding='utf8')
assert plugin._native_body({'skill':'issue-triage','text':'Preloaded.\n\n' + original}) == original
assert plugin._native_body({'skill':'issue-triage','text':'Preloaded.\n\n' + original + 'changed'}) is None
context.host_feature_refusal = lambda *_: 'disabled'
assert plugin._native_skill('issue-triage') is None
context.host_feature_refusal = lambda *_: None

# These input-side exclusions must return before gateway access.
assert call(is_first_turn=False) is None
assert call(parent_session_id='parent') is None
assert call(session_id='bad session') is None
assert call(platform='api') is None
assert call(user_message='No external tools') is None
for explicit in ('/issue-triage', '$issue-triage'):
    os.environ['THEHIVECOMB_HERMES_TRIAL_SHA256'] = hashlib.sha256(explicit.encode()).hexdigest()
    consent.turn_user_request = lambda: explicit
    assert call(user_message=explicit) is None
os.environ['THEHIVECOMB_HERMES_TRIAL_SHA256'] = hashlib.sha256(message.encode()).hexdigest()
consent.turn_user_request = lambda: message
consent.turn_user_request = lambda: 'different request'
assert call() is None
consent.turn_user_request = lambda: message
# A single plugin process should use a stable, opaque session id per session.
results = [call(), call(), call(session_id='synthetic-other-session')]
os.chmod(token_path, 0o644)
try:
    assert call() is None
finally:
    os.chmod(token_path, 0o600)
if os.environ.get('EXPECT_NATIVE_BODY') == '1':
    for value in (results[0], results[-1]):
        assert value and value['context'].endswith(original)
    assert results[1] is None or results[1]['context'].endswith(original)
print(json.dumps({'calls' : 3, 'outputs': [value is not None for value in results]}))
