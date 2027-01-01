"""Replay model output through the actual HTTP adapter and compiled gateway."""
import json
import os
import tempfile
import threading
import unittest
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import gemma


@contextmanager
def adapter():
    class Quiet(gemma.Handler):
        def log_message(self, *args):
            pass

    original = Path.cwd()
    with tempfile.TemporaryDirectory() as tmp, gemma.HTTPServer(('127.0.0.1', 0), Quiet) as server, \
            patch.multiple(gemma, tokenizer=Mock(), stream_generate=Mock(), make_sampler=Mock()):
        os.chdir(tmp)
        Path('gemma-key').write_text('fixture')
        gemma.tokenizer.apply_chat_template.return_value = 'prompt'
        worker = threading.Thread(target=server.serve_forever)
        worker.start()
        try:
            def send(prompt, text, stream=False, finish='stop', **extra):
                gemma.stream_generate.return_value = [SimpleNamespace(
                    text=text, generation_tokens=7, prompt_tokens=4, finish_reason=finish)]
                body = dict(model=gemma.MODEL_NAME, stream=stream, stream_options={'include_usage': True},
                            messages=[dict(role='user', content=prompt)], **extra)
                with closing(HTTPConnection(*server.server_address, timeout=5)) as conn:
                    conn.request('POST', '/v1/chat/completions', json.dumps(body),
                                 {'Authorization': 'Bearer fixture', 'Connection': 'close'})
                    res = conn.getresponse()
                    raw = res.read().decode()
                    if res.status != 200:
                        raise AssertionError(raw)
                if stream:
                    parts = [json.loads(line[6:]) for line in raw.splitlines()
                             if line.startswith('data: {')]
                    assert parts[-1]['usage']['total_tokens'] == 11
                    return ''.join(p['choices'][0]['delta'].get('content', '') for p in parts[:-1])
                data = json.loads(raw)
                assert data['usage']['total_tokens'] == 11
                return data['choices'][0]['message']['content']
            yield send
        finally:
            server.shutdown()
            worker.join()
            os.chdir(original)


class Delivery(unittest.TestCase):
    def test_delivery(self):
        binary = os.environ.get('COMB_DELIVERY_BINARY') or os.environ['COMB_BINARY']
        prompt = ('Preloaded skill: billing. Instructions already provided below.\n'
                  'Return just the requested JSON. Copy literal values exactly, including punctuation.')
        obj = '{"ação":"Pedir data.", "n":9007199254740993}'
        raw = '```json\n' + obj + '\n```'
        with patch.dict(os.environ, COMB_MODEL_ADAPT='1', COMB_DELIVERY_BINARY=str(Path(binary).resolve())), adapter() as send:
            for stream in (False, True):
                self.assertEqual(send(prompt, raw, stream), obj)
                stamp = '[Wed 2026-12-30 02:16 GMT+0] '
                self.assertEqual(send(stamp + prompt, raw, stream), obj)
                envelope = 'Conversation info: ⟦openclaw:ctx⟧\n```json\n{"sender":{"id":"example"}}\n```\n\n'
                self.assertEqual(send(stamp + envelope + prompt, raw, stream), obj)
                for bad_header in [envelope * 2, envelope.replace('sender', 'example'), envelope.replace('{"sender"', 'bad'), 'Example: ' + envelope]:
                    self.assertEqual(send(stamp + bad_header + prompt, raw, stream), raw)
                self.assertEqual(send(stamp + stamp + prompt, raw, stream), raw)
                self.assertEqual(send(stamp.replace('02:16', '26:16') + prompt, raw, stream), raw)
                self.assertEqual(send('data', raw, stream, response_format={'type': 'json_object'}), obj)
                self.assertEqual(send(prompt, raw, stream, 'length'), raw)
                self.assertEqual(send('Example: ' + prompt, raw, stream), raw)
                for bad in [raw + ' more', raw + raw, raw.replace('"n":', '"n":2,"n":'), raw[:-4]]:
                    self.assertEqual(send(prompt, bad, stream), bad)
            with patch.dict(os.environ, COMB_MODEL_ADAPT='0'):
                self.assertEqual(send(prompt, raw), raw)
            with patch.dict(os.environ, COMB_DELIVERY_BINARY='/missing/comb'):
                self.assertEqual(send(prompt, raw), raw)
            with patch.object(gemma.subprocess, 'run', side_effect=gemma.subprocess.TimeoutExpired('comb', 1)):
                self.assertEqual(send(prompt, raw), raw)
            with patch.object(gemma.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=b'{}')):
                nested = '```json\n{"data":{}}\n```'
                self.assertEqual(send(prompt, nested), nested)
            msg = dict(content=raw, tool_calls=[{}])
            self.assertIs(gemma.finish_response({}, msg, 'tool_calls'), msg)


if __name__ == '__main__':
    unittest.main()
