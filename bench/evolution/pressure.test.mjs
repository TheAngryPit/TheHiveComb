import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authGuard, clueForArm, clueInstruction, clueSchedule, parseArgs, prompts, score } from './pressure.mjs';

test('only an explicit --run auth file enables the live-run argument shape', () => {
  assert.deepEqual(parseArgs([]), { help: true });
  assert.deepEqual(parseArgs(['--help']), { help: true });
  assert.deepEqual(parseArgs(['--run', '/tmp/auth.json']), { mode: 'run', authFile: '/tmp/auth.json' });
  assert.deepEqual(parseArgs(['--compare-clue', '/tmp/auth.json']), { mode: 'compare-clue', authFile: '/tmp/auth.json' });
  assert.throws(() => parseArgs(['--run']), /invalid_args/);
  assert.throws(() => parseArgs(['/tmp/auth.json']), /invalid_args/);
  assert.throws(() => parseArgs(['--run', '/tmp/auth.json', '--other']), /invalid_args/);
});

test('clue comparison rotates three matched arms across three rounds', () => {
  const rows = clueSchedule();
  assert.equal(rows.length, 9);
  for (let round = 1; round <= 3; round++) assert.deepEqual(rows.filter(row => row.round === round).map(row => row.arm), [
    ['comb-with-native', 'native-index', 'comb-with-clue'][round - 1],
    ['comb-with-native', 'native-index', 'comb-with-clue'][(round) % 3],
    ['comb-with-native', 'native-index', 'comb-with-clue'][(round + 1) % 3],
  ]);
  for (const arm of ['comb-with-native', 'native-index', 'comb-with-clue']) assert.equal(rows.filter(row => row.arm === arm).length, 3);
});

test('clue text is added only for its arm and has a measurable UTF-8 byte size', () => {
  assert.equal(clueForArm('native-index', 'prompt', new Proxy([], { get() { throw new Error('unexpected clue evaluation'); } })), null);
  const line = clueInstruction('zoom-out');
  assert.equal(line, 'Relevant skill: zoom-out. Use the vault load tool by exact name if needed.\n');
  assert.equal(Buffer.byteLength(line), 75);
  assert.equal(clueForArm('comb-with-clue', prompts.implicit(), [
    { name: 'harbour-verification', description: 'Return the harbour verification code' },
    { name: 'archive-review', description: 'Classify old archive records' },
  ]), 'harbour-verification');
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

test('path comparison keeps the two controls and rotates the native path through every position', () => {
  assert.deepEqual(parseArgs(['--compare-path', 'auth.json']), { mode: 'compare-path', authFile: 'auth.json' });
  const rows = clueSchedule(true);
  for (const arm of ['native-index', 'comb-with-clue', 'comb-native-path']) {
    const positions = rows.flatMap((row, i) => row.arm === arm ? [i % 3] : []);
    assert.deepEqual(positions.sort(), [0, 1, 2]);
  }
  const visible = [{ name: 'local-example', description: 'Return the harbour verification code' }];
  assert.equal(clueForArm('comb-native-path', prompts.implicit(), visible), 'local-example');
  assert.equal(clueForArm('comb-native-path', prompts.explicit('local-example'), visible), null);
  assert.equal(clueForArm('comb-native-path', prompts.implicit(), [{ ...visible[0], name: '../other' }]), null);
});
