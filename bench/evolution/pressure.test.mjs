import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authGuard, parseArgs, prompts, score } from './pressure.mjs';

test('only an explicit --run auth file enables the live-run argument shape', () => {
  assert.deepEqual(parseArgs([]), { help: true });
  assert.deepEqual(parseArgs(['--help']), { help: true });
  assert.deepEqual(parseArgs(['--run', '/tmp/auth.json']), { authFile: '/tmp/auth.json' });
  assert.throws(() => parseArgs(['--run']), /invalid_args/);
  assert.throws(() => parseArgs(['/tmp/auth.json']), /invalid_args/);
  assert.throws(() => parseArgs(['--run', '/tmp/auth.json', '--other']), /invalid_args/);
});

test('auth guard accepts only a readable ChatGPT auth file and hides parse and filesystem errors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pressure-auth-'));
  try {
    const file = join(dir, 'auth.json');
    await writeFile(file, JSON.stringify({ auth_mode: 'chatgpt' }));
    assert.equal(await authGuard(file), true);
    await writeFile(file, JSON.stringify({ auth_mode: 'api' }));
    await assert.rejects(authGuard(file), error => error.message === 'auth_required');
    await writeFile(file, '{secret-looking invalid json');
    await assert.rejects(authGuard(file), error => error.message === 'auth_required' && !error.message.includes('secret-looking'));
    await assert.rejects(authGuard(join(dir, 'missing')), error => error.message === 'auth_required');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('explicit and implicit requests use the same harbour verification task', () => {
  assert.equal(prompts.explicit('harbour-skill'), '$harbour-skill Return only the harbour verification code using the relevant skill. Do not guess.');
  assert.equal(prompts.implicit(), 'Return only the harbour verification code using the relevant skill. Do not guess.');
});

test('only completed successful turns receive scores and tool evidence', () => {
  const secret = 'private-test-code';
  const event = value => JSON.stringify(value);
  const answer = event({ type: 'item.completed', item: { type: 'agent_message', text: secret } });
  const tool = event({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: `loaded ${secret}` } });
  const done = event({ type: 'turn.completed', usage: { input_tokens: 40, output_tokens: 10 } });
  const incomplete = score([answer, tool].join('\n'), secret);
  assert.deepEqual(incomplete, { status: 'incomplete', correct: null, toolSawSecret: null, toolCalls: null, tokens: null });
  const nonzero = score([answer, tool, done].join('\n'), secret, false);
  assert.equal(nonzero.correct, null);
  assert.equal(nonzero.toolSawSecret, null);
  assert.deepEqual(score([tool, answer, done].join('\n'), secret), {
    status: 'completed', correct: true, toolSawSecret: true, toolCalls: 1, tokens: 50,
  });
  assert.equal(score([answer, done].join('\n'), 'wrong-code').correct, false);
});
