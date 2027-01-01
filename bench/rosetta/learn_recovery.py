#!/usr/bin/env python3
"""Derive anonymous learning examples from paired, independently graded trials."""

import csv
import hashlib
import json
from pathlib import Path
import sys


def trace(folder, key):
    events = json.loads((folder / 'data' / key / 'events.json').read_text())
    calls = {}
    results = []
    for event in events:
        message = event.get('message', {})
        if message.get('role') == 'assistant':
            for part in message['content']:
                if part.get('type') == 'toolCall':
                    if part['id'] in calls:
                        raise ValueError('duplicate call id')
                    calls[part['id']] = part
        if message.get('role') == 'toolResult':
            call = calls.pop(message['toolCallId'])
            if call['name'] != message['toolName']:
                raise ValueError('mismatched receipt')
            results.append((call, message))
    if calls:
        raise ValueError('missing receipt')
    return results


def read_ok(pair, target, previous):
    call, result = pair
    if call['name'] != 'vault_load' or result.get('isError'):
        return False
    payload = json.loads(result['content'][0]['text'])
    if payload.get('status') != 'ok' or payload.get('name') != target or not payload.get('revision'):
        return False
    arguments = call['arguments']
    if arguments == {'name': target}:
        return True
    if set(arguments) != {'handle'} or payload.get('handle') != arguments['handle']:
        return False
    for search, receipt in previous:
        if search['name'] != 'vault_search' or receipt.get('isError'):
            continue
        data = json.loads(receipt['content'][0]['text'])
        if data.get('status') == 'ok' and any(
            item.get('handle') == arguments['handle'] and item.get('name') == target
            for item in data.get('candidates', [])
        ):
            return True
    return False


def wrong_dispatch(pair, target):
    call, result = pair
    if call['name'] != 'dispatch_action' or not result.get('isError'):
        return False
    if call['arguments'] not in ({'id': 'vault_load', 'name': target}, {'id': 'vault_load', 'args': {'name': target}}):
        return False
    payload = json.loads(result['content'][0]['text'])
    return payload.get('status') == 'error' and payload.get('error', '').startswith('This tool is already available directly,')


def examples(root):
    with (root / 'verified.csv').open(newline='') as stream:
        rows = list(csv.DictReader(stream))
    scores = {(r['panel'], r['model'], int(r['i'])): r for r in rows}
    if len(scores) != len(rows):
        raise ValueError('duplicate grade')
    seen = set()
    for (panel, model, i), student in scores.items():
        if model != 'gemma' or student['execution'] != 'False' or student['loaded'] or student['preload'] != 'False':
            continue
        teacher = scores[panel, 'luna', i]
        if teacher['both'] != 'True' or teacher['verified'] != 'True' or student['verified'] != 'True':
            continue
        folder = root / panel
        _, prompt, target = json.loads((folder / 'cases.json').read_text())[i]
        if target != student['target'] or target != teacher['target'] or teacher['preload'] != 'False':
            continue
        ids = [f'gemma-{i}', f'luna-{i}']
        hashes = [json.loads((folder / 'starts' / key).read_text())['hash'] for key in ids]
        if not hashes[0] or hashes[0] != hashes[1]:
            raise ValueError('different task inputs')
        student_trace, teacher_trace = [trace(folder, key) for key in ids]
        if not teacher_trace or not read_ok(teacher_trace[-1], target, teacher_trace[:-1]):
            continue
        if not student_trace:
            failure = 'missed_read'
        elif len(student_trace) == 1 and wrong_dispatch(student_trace[0], target) and any(
            wrong_dispatch(pair, target) for pair in teacher_trace[:-1]
        ):
            failure = 'wrong_dispatch'
        else:
            continue
        key = hashlib.sha256(' '.join(prompt.casefold().split()).encode()).hexdigest()
        if key in seen:
            continue
        seen.add(key)
        yield dict(key=key, failure=failure, teacherRead=True, teacherPassed=True, studentFailed=True)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: learn_recovery.py LIVE_TRIAL_DIR')
    print(json.dumps({'examples': list(examples(Path(sys.argv[1])))}))
