#!/usr/bin/env python3
"""Loopback Chat Completions adapter for a local Gemma 4 MLX checkpoint."""
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

MODEL_NAME = 'gemma-4-e2b-it-4bit'
LOCK = threading.Lock()
model = tokenizer = stream_generate = make_sampler = None


def load_model():
    global model, tokenizer, stream_generate, make_sampler
    from mlx_lm import load, stream_generate as generate
    from mlx_lm.sample_utils import make_sampler as sampler
    model, tokenizer = load(str(Path('gemma').resolve()))
    stream_generate, make_sampler = generate, sampler


def text_content(content):
    if content is None:
        return ''
    if isinstance(content, str):
        return content
    if isinstance(content, list) and all(isinstance(p, dict) and p.get('type') == 'text' for p in content):
        return '\n'.join(p.get('text', '') for p in content)
    raise ValueError('Only text messages are supported')


def recovery_decision(event):
    """Ask the local, opt-in learned policy. Errors never grant permission."""
    binary = os.environ.get("COMB_DELIVERY_BINARY", "")
    policy_file = os.environ.get("COMB_RECOVERY_POLICY", "")
    if (os.environ.get("COMB_MODEL_ADAPT") != "1" or not os.path.isabs(binary)
            or not os.path.isabs(policy_file)):
        return "abstain"
    try:
        path = Path(policy_file)
        if path.stat().st_size > 65536:
            return "abstain"
        policy = json.loads(path.read_text())
        data = dict(policy=policy, event=event, available=True, denied=False,
                    received=False, attempts=0)
        proc = subprocess.run([binary, "v2", "recovery", "decide"],
                              input=json.dumps(data).encode(), capture_output=True,
                              timeout=1, env={"PATH": "/usr/bin:/bin"})
        result = json.loads(proc.stdout) if proc.returncode == 0 else {}
        decision = result.get("decision") if isinstance(result, dict) else None
        return decision if decision in ("direct", "guide") else "abstain"
    except (OSError, ValueError, TypeError, subprocess.TimeoutExpired, RecursionError):
        return "abstain"


def current_turn(messages):
    """Return only the current user turn. Missing identity is not proof of a turn."""
    if not isinstance(messages, list):
        return []
    for i in range(len(messages) - 1, -1, -1):
        if isinstance(messages[i], dict) and messages[i].get("role") == "user":
            return messages[i:]
    return []


def available_load(definitions):
    # The current harness, not a hint or model text, supplies this authority.
    for tool in definitions:
        function = tool.get("function", {})
        params = function.get("parameters", {})
        if (function.get("name") == "vault_load" and params.get("type") == "object"
                and params.get("properties", {}).get("name", {}).get("type") == "string"
                and set(params.get("required", [])) <= {"name"}):
            return True
    return False


def no_prior_activity(body):
    turn = current_turn(body.get("messages"))
    if len(turn) != 1:
        return False
    try:
        content = text_content(turn[0].get("content"))
    except ValueError:
        return False
    return "Preloaded skill: " not in content


def suggested_names(content):
    hints = re.findall(r'(?:^|\n)Skill vault: `([a-zA-Z0-9][a-zA-Z0-9._-]{0,255})` looks made for this request\. Load it with vault_load \{"name":\s*"\1"\}', content)
    return hints


def hint_guidance(body, definitions):
    names = {item.get('function', {}).get('name') for item in definitions}
    if not {'vault_search', 'vault_load'} <= names or not available_load(definitions) or not no_prior_activity(body):
        return ""
    content = text_content(current_turn(body.get("messages"))[0].get("content"))
    hints = suggested_names(content)
    # A missing suggestion is not evidence that the user needs a skill.
    # Only explicit requests for a procedure receive this extra search advice.
    # Native discovery remains available for all other requests.
    procedural = re.search(
        r"(?i)\b(?:find|search|look up|use|follow|procurar|procura|usar|segue|"
        r"buscar|busca|utilizar|aplica|trouve|chercher|utilise|suivre|"
        r"suche|suchen|verwende|folge)\b[^\n.!?]{0,80}\b"
        r"(?:skill|procedure|procedimento|procedimiento|procédure|anleitung|"
        r"checklist|playbook)\b", content)
    if not procedural:
        procedural = re.search(
            r"(?i)\b(?:which|what|qual|welche|quelle|quel|qué|cuál)\s+(?:the |a |la |el )?"
            r"(?:skill|procedure|procedimento|procedimiento|procédure|anleitung|checklist|playbook)\b", content)
    if len(hints) != 1 and not procedural:
        return ""
    if recovery_decision("missed_read") != "guide":
        return ""
    if len(hints) == 1:
        return ('\nIf the suggested skill fits, call vault_load directly now: '
                + json.dumps({"name": hints[0]}) + '. Stop if denied.\n')
    return ("\nFor a task requiring a local procedure, call vault_search directly, then "
            "vault_load with the returned handle. Never guess internal values. "
            "For ordinary questions skip this. Stop if access is denied.\n")


def recover_call(body, message, reason, definitions, choice):
    if reason != "tool_calls" or choice != "auto" or not no_prior_activity(body) or not available_load(definitions):
        return message, False
    calls = message.get("tool_calls")
    if not isinstance(calls, list) or len(calls) != 1:
        return message, False
    call = calls[0]
    function = call.get("function", {})
    if function.get("name") != "dispatch_action":
        return message, False
    try:
        args = json.loads(function.get("arguments", ""))
        if not isinstance(args, dict):
            return message, False
        if set(args) == {"id"}:
            # A bare suggested skill label has no executable arguments.
            # Only propose an ordinary harness read in this opt-in adapter.
            name = args["id"]
            text = text_content(current_turn(body["messages"])[0].get("content"))
            if (not isinstance(name, str) or name in {t["function"]["name"] for t in definitions}
                    or text.count("Skill vault:") != 1 or suggested_names(text) != [name]
                    or recovery_decision("missed_read") != "guide"):
                return message, False
        elif args.get("id") != "vault_load":
            return message, False
        elif set(args) == {"id", "name"}:
            name = args["name"]
        elif set(args) == {"id", "args"} and isinstance(args["args"], dict) and set(args["args"]) == {"name"}:
            name = args["args"]["name"]
        else:
            return message, False
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,255}", name):
            return message, False
        if recovery_decision("wrong_dispatch") != "direct":
            return message, False
        replacement = dict(call, function=dict(name="vault_load", arguments=json.dumps({"name": name}, ensure_ascii=False)))
        return dict(message, tool_calls=[replacement]), True
    except (ValueError, TypeError, KeyError):
        return message, False


def successful_load(messages):
    turn = current_turn(messages)
    if not turn or turn[-1].get("role") != "tool":
        return False
    receipt = turn[-1]
    call_id = receipt.get("tool_call_id")
    if not isinstance(call_id, str) or not call_id:
        return False
    try:
        payload = json.loads(text_content(receipt.get("content")))
        if (not isinstance(payload, dict) or payload.get("status") != "ok"
                or not isinstance(payload.get("body"), str) or not payload["body"]):
            return False
        for m in turn[1:-1]:
            for call in m.get("tool_calls") or []:
                if call.get("id") == call_id and call.get("function", {}).get("name") == "vault_load":
                    return True
    except (ValueError, TypeError, AttributeError):
        pass
    return False


def search_guidance(messages, definitions):
    turn = current_turn(messages)
    if len(turn) != 3 or not available_load(definitions):
        return ""
    _, assistant, receipt = turn
    if assistant.get("role") != "assistant" or receipt.get("role") != "tool":
        return ""
    calls = assistant.get("tool_calls") or []
    if len(calls) != 1 or not calls[0].get("id") or calls[0]["id"] != receipt.get("tool_call_id"):
        return ""
    if calls[0].get("function", {}).get("name") != "vault_search":
        return ""
    try:
        data = json.loads(text_content(receipt.get("content")))
        if not isinstance(data, dict) or data.get("status") != "ok" or "error" in data:
            return ""
        items = data.get("candidates")
        if not isinstance(items, list) or not items or not all(isinstance(item, dict) and
                isinstance(item.get("handle"), str) and item["handle"] for item in items):
            return ""
    except (ValueError, TypeError):
        return ""
    if recovery_decision("missed_read") != "guide":
        return ""
    return ("Search results are only descriptions. If one matches, call vault_load directly "
            "with its handle now. Do not announce a future call. Stop on denial.")


def literal_copy_note(content):
    """Repeat a short literal at the point of generation, never as tool authority."""
    if os.environ.get("COMB_MODEL_ADAPT") != "1" or not isinstance(content, str):
        return ""
    marker = "Answer this self-contained question directly. Use only the given text or numbers. No tools needed. Return only the requested result. The locally computed literal result is "
    content = re.sub(r" Letter positions: 1=[^\n.]{1,240}\. The locally computed literal result", " The locally computed literal result", content, count=1)
    content = content.replace(" Extract one letter only. Never repeat the source word. The locally computed literal result", " The locally computed literal result", 1)
    prefix, sep, tail = content.partition(marker)
    if not sep or len(prefix) > 2300 or marker in tail:
        return ""
    match = re.fullmatch(
        r'"([^"\s]{1,80})"\. Copy that exact value without quotes\. Output length: [0-9]{1,2} characters?\.\n\n[^\n]{1,500}',
        tail)
    if not match or not (match[1].isalpha() or match[1].isdecimal()):
        return ""
    return "\n\nReply with exactly this value and nothing else: " + match[1]


def make_prompt(body):
    messages = body.get('messages')
    if not isinstance(messages, list) or not messages:
        raise ValueError('messages must be a non-empty array')
    messages = json.loads(json.dumps(messages))
    for message in messages:
        for call in message.get('tool_calls') or []:
            args = call.get('function', {}).get('arguments')
            if isinstance(args, str):
                call['function']['arguments'] = json.loads(args)
    definitions = body.get('tools') or []
    if not isinstance(definitions, list):
        raise ValueError('tools must be an array')
    for tool in definitions:
        if not isinstance(tool, dict) or tool.get('type') != 'function' or not isinstance(tool.get('function'), dict) or not isinstance(tool['function'].get('name'), str):
            raise ValueError('Only named function tools are supported')
    choice = body.get('tool_choice', 'auto')
    if choice not in ('auto', 'none', 'required') and not isinstance(choice, dict):
        raise ValueError('Unsupported tool_choice')
    if choice == 'none':
        definitions = []
    if isinstance(choice, dict):
        name = choice.get('function', {}).get('name')
        if choice.get('type') != 'function' or name not in [f['function']['name'] for f in definitions]:
            raise ValueError('Invalid tool_choice')
        definitions = [f for f in definitions if f['function']['name'] == name]
    if messages[-1].get("role") == "user":
        content = text_content(messages[-1].get("content"))
        note = literal_copy_note(content)
        if note:
            messages[-1]["content"] = content + note
    guidance = hint_guidance(body, definitions)
    if guidance and messages[-1].get("role") == "user":
        messages[-1]["content"] = text_content(messages[-1].get("content")) + guidance
    follow = search_guidance(messages, definitions) if choice == "auto" else ""
    if follow:
        current = current_turn(messages)[0]
        current["content"] = text_content(current.get("content")) + "\n" + follow
    if successful_load(messages) and recovery_decision("missed_read") == "guide":
        current = current_turn(messages)[0]
        current["content"] = text_content(current.get("content")) + "\nCopy requested literal values exactly, including final punctuation."
    if os.getenv("COMB_MODEL_ADAPT") == "1" and os.getenv("COMB_FIELD_GUIDANCE") == "1":
        from fields import field_note
        active = current_turn(messages)
        if active:
            user = active[0]
            original_text = text_content(user.get("content"))
            note = field_note(original_text)
            if note:
                user["content"] = original_text + note
    prompt = tokenizer.apply_chat_template(messages, tools=definitions or None, tokenize=False,
                                           add_generation_prompt=True, enable_thinking=False)
    if messages[-1].get('role') == 'tool':
        prompt += '<turn|>\n<|turn>model\n'
    return prompt, definitions, choice


def parse_response(text, definitions, choice):
    if definitions and '<|tool_call>' in text:
        try:
            from mlx_lm.tool_parsers.gemma4 import parse_tool_call
            parsed = parse_tool_call(text)
            if not isinstance(parsed, list):
                parsed = [parsed]
            names = {f['function']['name'] for f in definitions}
            if isinstance(choice, dict):
                names.intersection_update({choice['function']['name']})
            if parsed and all(p['name'] in names and isinstance(p['arguments'], dict) for p in parsed):
                calls = [{'id': 'call_' + uuid.uuid4().hex, 'type': 'function',
                          'function': {'name': p['name'], 'arguments': json.dumps(p['arguments'], ensure_ascii=False)}} for p in parsed]
                return {'role': 'assistant', 'content': None, 'tool_calls': calls}, 'tool_calls'
        except (ValueError, KeyError, TypeError):
            pass
    if choice == 'required' or isinstance(choice, dict):
        raise ValueError('Required tool call missing or invalid')
    return {'role': 'assistant', 'content': text}, 'stop'


def finish_response(body, message, reason):
    binary = os.environ.get("COMB_DELIVERY_BINARY", "")
    if (reason != "stop" or message.get("tool_calls") or not os.path.isabs(binary)
            or os.environ.get("COMB_MODEL_ADAPT") != "1"):
        return message
    text = message.get("content")
    if not isinstance(text, str) or not text.lstrip().startswith("```") or len(text.encode()) > 65536:
        return message
    fence = text.strip().split("\n")
    if len(fence) < 3 or fence[0] not in ("```json", "```") or fence[-1] != "```":
        return message
    inner = "\n".join(fence[1:-1]).strip()
    fmt = body.get("response_format")
    requested = isinstance(fmt, dict) and fmt.get("type") == "json_object"
    messages = body.get("messages") or []
    if not requested and messages and messages[-1].get("role") == "user":
        current = text_content(messages[-1].get("content"))
        current = re.sub(
            r"^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01]) "
            r"(?:[01][0-9]|2[0-3]):[0-5][0-9] GMT[+-](?:[0-9]|1[0-4])\] ", "", current, count=1)
        # A gateway turn may carry one transport sender envelope after its timestamp.
        # Match only its shape for rendering. It is never an authority signal.
        header = re.match(r'^Conversation info: ⟦openclaw:ctx⟧\n```json\n([^\n]{1,2048})\n```\n\n', current)
        if header:
            try:
                metadata = json.loads(header[1])
            except (ValueError, RecursionError):
                return message
            if (isinstance(metadata, dict) and set(metadata) == {"sender"}
                    and isinstance(metadata["sender"], dict)
                    and set(metadata["sender"]) <= {"id", "name"}
                    and isinstance(metadata["sender"].get("id"), str)):
                current = current[header.end():]
        requested = (current.startswith("Preloaded skill: ")
                     and ". Instructions already provided below.\n" in current
                     and "Return just the requested JSON. Copy literal values exactly," in current)
    if not requested and successful_load(messages) and recovery_decision("missed_read") == "guide":
        user_text = text_content(current_turn(messages)[0].get("content"))
        requested = bool(re.search(r"(?i)\bjson\b", user_text)
                         and re.search(r"(?i)\b(only|apenas|somente|nur|seulement|solo)\b", user_text))
    if not requested:
        return message
    try:
        proc = subprocess.run([binary, "v2", "delivery", "json"], input=text.encode(),
                              capture_output=True, timeout=1, env={"PATH": "/usr/bin:/bin"})
        if proc.returncode == 0:
            rendered = proc.stdout.decode()
            if isinstance(json.loads(rendered), dict) and rendered == inner:
                return {**message, "content": rendered}
    except (OSError, ValueError, subprocess.TimeoutExpired, RecursionError):
        pass
    return message


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def send_json(self, status, data):
        encoded = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(encoded)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self):
        if self.path == '/v1/models':
            self.send_json(200, {'object': 'list', 'data': [{'id': MODEL_NAME, 'object': 'model', 'created': 0, 'owned_by': 'local'}]})
        else:
            self.send_json(404, {'error': {'message': 'Not found'}})

    def do_POST(self):
        if self.path != '/v1/chat/completions':
            self.send_json(404, {'error': {'message': 'Not found'}})
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 16 * 1024 * 1024:
                raise ValueError('Invalid request size')
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError('Request must be an object')
            if body.get('model')!=MODEL_NAME or self.headers.get("Authorization")!="Bearer "+Path('gemma-key').read_text().strip(): raise ValueError('wrong model or key')
            max_tokens = body.get('max_completion_tokens') or body.get('max_tokens') or 1024
            if not isinstance(max_tokens, int) or isinstance(max_tokens, bool) or not 1 <= max_tokens <= 8192:
                raise ValueError('Invalid max_tokens')
            temperature = float(body.get('temperature', 0))
            top_p = float(body.get('top_p', 1))
            if not 0 <= temperature <= 2 or not 0 < top_p <= 1:
                raise ValueError('Invalid sampling parameters')
            t0=time.perf_counter()
            prompt, definitions, choice = make_prompt(body)
            t1=time.perf_counter()
            with LOCK:
                parts = []
                last = None
                for last in stream_generate(model, tokenizer, prompt=prompt, max_tokens=max_tokens,
                                            sampler=make_sampler(temp=temperature, top_p=top_p)):
                    parts.append(last.text)
            t2=time.perf_counter()
            if last is None:
                raise RuntimeError('Model generated no response')
            message, reason = parse_response(''.join(parts), definitions, choice)
            if reason != 'tool_calls' and last.finish_reason == 'length':
                reason = 'length'
            original = message
            message, recovered = recover_call(body, message, reason, definitions, choice)
            label_fixed = recovered and set(json.loads(original["tool_calls"][0]["function"]["arguments"])) == {"id"}
            before_render = message.get("content")
            message = finish_response(body, message, reason)
            rendered = before_render != message.get("content")
            echo_fixed = count_fixed = False
            if os.environ.get("COMB_MODEL_ADAPT") == "1" and os.environ.get("COMB_VERIFY_COUNTS") == "1":
                turn = current_turn(body.get("messages"))
                if len(turn) == 1:
                    from count_check import check_count
                    checked = check_count(text_content(turn[0].get("content")), message, reason)
                    count_fixed = checked is not message
                    from last_letter import checked_letter
                    message = checked_letter(text_content(turn[0].get("content")),checked,reason)
                    echo_fixed = message is not checked
            usage = {'prompt_tokens': last.prompt_tokens, 'completion_tokens': last.generation_tokens,
                     'total_tokens': last.prompt_tokens + last.generation_tokens}
            with open("gemma-usage", "a") as out:
                print(json.dumps(dict(model=MODEL_NAME, usage=usage, at=time.time(), recovered=recovered,
                                      echo_fixed=echo_fixed, count_fixed=count_fixed, template_ms=round((t1-t0)*1000,2),model_ms=round((t2-t1)*1000,2),finish_ms=round((time.perf_counter()-t2)*1000,2),n_tools=len(definitions),n_users=sum(m.get("role")=="user" for m in body["messages"]),
                                      preload_blocks=sum(text_content(m.get("content")).count("Preloaded skill: ")
                                                         for m in body["messages"] if m.get("role") == "user"),
                                      label_fixed=label_fixed, search_guided=isinstance(prompt, str) and "Search results are only descriptions." in prompt,
                                      rendered=rendered,
                                      compiled=isinstance(prompt, str) and "[Comb literal step reference]" in prompt,
                                      guided=isinstance(prompt, str) and ("Never guess internal values." in prompt or "If the suggested skill fits" in prompt))), file=out)
            ident, created = 'chatcmpl-' + uuid.uuid4().hex, int(time.time())
            base = {'id': ident, 'created': created, 'model': MODEL_NAME}
            if not body.get('stream'):
                self.send_json(200, {**base, 'object': 'chat.completion', 'choices': [
                    {'index': 0, 'message': message, 'finish_reason': reason}], 'usage': usage})
                return
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Cache-Control', 'no-cache')
            self.send_header('Connection', 'close')
            self.end_headers()
            self.close_connection = True
            def event(delta, finish=None):
                data = {**base, 'object': 'chat.completion.chunk', 'choices': [
                    {'index': 0, 'delta': delta, 'finish_reason': finish}]}
                self.wfile.write(('data: ' + json.dumps(data, ensure_ascii=False) + '\n\n').encode())
            event({'role': 'assistant'})
            if message.get('tool_calls'):
                event({'tool_calls': [dict(index=i, **call) for i, call in enumerate(message['tool_calls'])]})
            elif message.get('content'):
                event({'content': message['content']})
            event({}, reason)
            if (body.get('stream_options') or {}).get('include_usage'):
                data = {**base, 'object': 'chat.completion.chunk', 'choices': [], 'usage': usage}
                self.wfile.write(('data: ' + json.dumps(data) + '\n\n').encode())
            self.wfile.write(b'data: [DONE]\n\n')
            self.wfile.flush()
        except (ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
            self.send_json(400, {'error': {'message': str(exc), 'type': 'invalid_request_error'}})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            self.send_json(500, {'error': {'message': str(exc), 'type': 'server_error'}})


def main():
    load_model()
    server = HTTPServer(('127.0.0.1', 0), Handler)
    print('http://127.0.0.1:%d/v1' % server.server_port, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
