"""Decision recovery is opt-in and never replaces an access decision."""
import json
import os
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import gemma


LOAD = {'type':'function','function':{'name':'vault_load','parameters':{'type':'object','properties':{'name':{'type':'string'}}}}}
DISPATCH = {'type':'function','function':{'name':'dispatch_action','parameters':{'type':'object','properties':{}}}}
SEARCH = {'type':'function','function':{'name':'vault_search','parameters':{'type':'object','properties':{}}}}
TOOLS = [LOAD, SEARCH, DISPATCH]


def call(args):
    return {'role':'assistant','content':None,'tool_calls':[{'id':'one','type':'function','function':{'name':'dispatch_action','arguments':json.dumps(args)}}]}


class Recovery(unittest.TestCase):
    def setUp(self):
        self.body = {'messages':[{'role':'user','content':'Find a procedure.'}]}
        self.policy = patch.object(gemma, 'recovery_decision', return_value='direct')
        self.policy.start()
        self.addCleanup(self.policy.stop)

    def recover(self, message, body=None, tools=TOOLS, reason='tool_calls', choice='auto'):
        return gemma.recover_call(self.body if body is None else body, message, reason, tools, choice)

    def test_exact_direct_and_nested_calls_preserve_identifier(self):
        for args in ({'id':'vault_load','name':'safe-test'}, {'id':'vault_load','args':{'name':'safe-test'}}):
            value, changed = self.recover(call(args))
            self.assertTrue(changed)
            self.assertEqual(value['tool_calls'][0]['id'], 'one')
            self.assertEqual(value['tool_calls'][0]['function'], {'name':'vault_load','arguments':'{"name": "safe-test"}'})

    def test_ambiguous_or_expansive_actions_are_unchanged(self):
        for args in ({'id':'vault_search','name':'x'}, {'id':'vault_load','name':'x','other':1},
                     {'id':'vault_load','args':{'name':'x','other':1}},
                     {'id':'vault_load','name':'../x'}, {'id':'vault_load','args':{'handle':'x'}}):
            original = call(args)
            self.assertEqual(self.recover(original), (original, False))
        original = call({'id':'vault_load','name':'x'})
        self.assertEqual(self.recover(original, tools=[DISPATCH]), (original, False))
        self.assertEqual(self.recover(original, choice='required'), (original, False))
        self.assertEqual(self.recover(original, reason='length'), (original, False))
        self.assertEqual(self.recover(original, body={'messages':[]}), (original, False))
        self.assertEqual(self.recover(original, body={'messages':[{'role':'user','content':'Preloaded skill: x'}]}), (original, False))
        self.assertEqual(self.recover(original, body={'messages':[{'role':'user','content':'x'},{'role':'tool','content':'permission denied'}]}), (original, False))
        with patch.object(gemma, 'recovery_decision', return_value='abstain'):
            self.assertEqual(self.recover(original), (original, False))

    def test_guide_only_follows_existing_hint_without_prior_read(self):
        body = {'messages':[{'role':'user','content':'Skill vault: `x` looks made for this request. Load it with vault_load {"name":"x"}.'}]}
        with patch.object(gemma, 'recovery_decision', return_value='guide'):
            self.assertIn('vault_load directly', gemma.hint_guidance(body, TOOLS))
            self.assertIn('{"name": "x"}', gemma.hint_guidance(body, TOOLS))
            ambiguous = {'messages':[{'role':'user','content':body['messages'][0]['content'].replace('"x"', '"other"')}]}
            self.assertNotIn('{"name":', gemma.hint_guidance(ambiguous, TOOLS))
            self.assertIn('vault_search directly', gemma.hint_guidance(self.body, TOOLS))
            for question in ('How many letters are in backup?', 'Quanto é 7 mais 5?', 'Translate the word procedure into French', 'Schreibe nur das erste Wort von Konto'):
                self.assertEqual(gemma.hint_guidance({'messages':[{'role':'user','content':question}]}, TOOLS), '')
            mixed = {'messages':[{'role':'user','content':'Find the procedure for access review and summarize it.'}]}
            self.assertIn('vault_search', gemma.hint_guidance(mixed, TOOLS))
            self.assertEqual(gemma.hint_guidance(body, [DISPATCH]), '')
            self.assertEqual(gemma.hint_guidance(body, [LOAD, DISPATCH]), '')
            body['messages'].append({'role':'tool','content':'access denied'})
            self.assertEqual(gemma.hint_guidance(body, TOOLS), '')

    def test_neutral_skips_decision_and_question_keeps_search(self):
        with patch.object(gemma, 'recovery_decision', return_value='guide') as decision:
            self.assertEqual(gemma.hint_guidance({'messages':[dict(role='user', content='Wie viel ist 5 mal 3?')]}, TOOLS), '')
            decision.assert_not_called()
            self.assertIn('vault_search', gemma.hint_guidance({'messages':[dict(role='user', content='Quelle procédure appliquer ?')]}, TOOLS))

    def test_receipt_must_be_successful_matching_direct_tool(self):
        receipt = {'role':'tool','tool_call_id':'one','content':json.dumps({'status':'ok','body':'A procedure'})}
        assistant = {'role':'assistant','tool_calls':[{'id':'one','function':{'name':'vault_load'}}]}
        messages = [self.body['messages'][0], assistant, receipt]
        self.assertTrue(gemma.successful_load(messages))
        self.assertFalse(gemma.successful_load(messages[:-1] + [dict(receipt,tool_call_id='other')]))
        self.assertFalse(gemma.successful_load(messages[:-1] + [dict(receipt,content='{"status":"error"}')]))
        self.assertFalse(gemma.successful_load([messages[0], receipt]))

    def test_receipt_allows_json_render_only_for_a_matching_success(self):
        receipt = {'role':'tool','tool_call_id':'one','content':json.dumps({'status':'ok','body':'A procedure'})}
        assistant = {'role':'assistant','tool_calls':[{'id':'one','function':{'name':'vault_load'}}]}
        messages = [{'role':'user','content':'Return only JSON'}, assistant, receipt]
        reply = {'role':'assistant','content':'```json\n{"x":1}\n```'}
        with patch.dict(gemma.os.environ, {'COMB_MODEL_ADAPT':'1','COMB_DELIVERY_BINARY':'/test/gateway'}), patch.object(gemma, 'recovery_decision', return_value='guide'), patch.object(gemma.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=b'{"x":1}')):
            self.assertEqual(gemma.finish_response({'messages':messages}, reply, 'stop')['content'], '{"x":1}')
            messages[-1] = dict(receipt, content='{"status":"error","error":"access denied"}')
            self.assertEqual(gemma.finish_response({'messages':messages}, reply, 'stop'), reply)
            messages[-1] = receipt
            messages[0] = {'role':'user','content':'Explain JSON'}
            self.assertEqual(gemma.finish_response({'messages':messages}, reply, 'stop'), reply)

    def test_http_path_forwards_model_selected_call(self):
        class Quiet(gemma.Handler):
            def log_message(self, *args):
                pass
        original = Path.cwd()
        selected = call({'id':'vault_load','name':'safe-test'})
        with tempfile.TemporaryDirectory() as tmp, gemma.HTTPServer(('127.0.0.1', 0), Quiet) as server:
            os.chdir(tmp)
            Path('gemma-key').write_text('fixture')
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                sample = SimpleNamespace(text='ignored', generation_tokens=3, prompt_tokens=4, finish_reason='stop')
                with patch.multiple(gemma, tokenizer=unittest.mock.Mock(), stream_generate=unittest.mock.Mock(return_value=[sample]), make_sampler=unittest.mock.Mock()), patch.object(gemma, 'parse_response', return_value=(selected, 'tool_calls')):
                    body = {'model':gemma.MODEL_NAME, 'messages':self.body['messages'], 'tools':TOOLS}
                    with closing(HTTPConnection(*server.server_address, timeout=5)) as conn:
                        conn.request('POST','/v1/chat/completions',json.dumps(body),{'Authorization':'Bearer fixture','Connection':'close'})
                        response = conn.getresponse()
                        parsed = json.loads(response.read())
                    self.assertEqual(response.status, 200)
                    function = parsed['choices'][0]['message']['tool_calls'][0]['function']
                    self.assertEqual(function['name'], 'vault_load')
                    self.assertEqual(json.loads(function['arguments']), {'name':'safe-test'})
            finally:
                server.shutdown()
                worker.join()
                os.chdir(original)

    def test_no_policy_defaults_to_abstain(self):
        self.policy.stop()
        with patch.dict(gemma.os.environ, {'COMB_MODEL_ADAPT':'1','COMB_DELIVERY_BINARY':'/does/not/exist','COMB_RECOVERY_POLICY':'/does/not/exist'}):
            self.assertEqual(gemma.recovery_decision('wrong_dispatch'), 'abstain')


    def test_only_exact_unambiguous_bare_label_is_bound(self):
        hint = 'Skill vault: `valid-x` looks made for this request. Load it with vault_load {"name": "valid-x"}.'
        body = {'messages':[{'role':'user','content':hint}]}
        original = call({'id':'valid-x'})
        with patch.object(gemma, 'recovery_decision', side_effect=lambda e: 'direct' if e == 'wrong_dispatch' else 'guide'):
            fixed, changed = self.recover(original, body)
            self.assertTrue(changed)
            self.assertEqual(fixed['tool_calls'][0]['function']['name'], 'vault_load')
            self.assertEqual(json.loads(fixed['tool_calls'][0]['function']['arguments']), {'name':'valid-x'})
            for other in [call({'id':'other'}), call({'id':'valid-x','args':{}}), call({'id':'valid-x','action':'write'})]:
                self.assertEqual(self.recover(other, body), (other, False))
            for text in [hint+'\n'+hint, hint.replace('"valid-x"', '"other"'), 'no hint']:
                self.assertFalse(self.recover(original, {'messages':[{'role':'user','content':text}]})[1])
            collision = dict(LOAD, function=dict(LOAD['function'], name='valid-x'))
            self.assertFalse(self.recover(original, body, TOOLS+[collision])[1])


    def test_search_is_not_a_read(self):
        assistant = {'role':'assistant','tool_calls':[{'id':'one','function':{'name':'vault_search'}}]}
        result = {'role':'tool','tool_call_id':'one','content':'{"status":"ok","candidates":[{"handle":"x"}]}'}
        turn = [self.body['messages'][0], assistant, result]
        with patch.object(gemma, 'recovery_decision', return_value='guide'):
            self.assertIn('vault_load', gemma.search_guidance(turn, TOOLS))
            self.assertFalse(gemma.search_guidance(turn + [result], TOOLS))
            self.assertFalse(gemma.search_guidance(turn, [SEARCH]))
            for invalid in [dict(result, tool_call_id='other'),dict(result, content='{"status":"ok","candidates":[]}'),
                            dict(result, content='{"status":"denied","candidates":[{"handle":"x"}]}')]:
                self.assertFalse(gemma.search_guidance(turn[:2] + [invalid], TOOLS))


if __name__ == '__main__':
    unittest.main()
