import assert from 'node:assert/strict';
import test from 'node:test';
import { handleVaultMcp, vaultInstructions } from '../src/vault/mcp.js';
import { initializeReply, instructionsFrom, resultOf, vaultOf } from './fixtures/vault-reach.js';

test('the initialize reply tells the agent to search first and names the skills it may see', async () => {
  const { vault, done } = await vaultOf(['tide-chart', 'jam-recipe', 'kite-repair']);
  try {
    const text = await instructionsFrom(vault);
    assert.ok(text.startsWith(vaultInstructions));
    assert.match(text, /search the vault before starting any task a skill could cover/i);
    for (const name of ['tide-chart', 'jam-recipe', 'kite-repair']) assert.ok(text.includes(name), name);
    assert.doesNotMatch(text, /\d+ more/);
  } finally { await done(); }
});

test('only skills the caller is allowed to see are named', async () => {
  const { vault, done } = await vaultOf(['tide-chart', 'jam-recipe', 'kite-repair']);
  try {
    const text = await instructionsFrom(vault, { allow: (skill) => skill.name !== 'jam-recipe' });
    assert.ok(text.includes('tide-chart') && text.includes('kite-repair'));
    assert.ok(!text.includes('jam-recipe'));
  } finally { await done(); }
});

test('with 200 skills the instructions stay under 4096 characters and say how many names were left out', async () => {
  const names = Array.from({ length: 200 }, (_, index) => `skill-number-${String(index).padStart(3, '0')}-with-a-long-descriptive-name`);
  const { vault, done } = await vaultOf(names);
  try {
    const text = await instructionsFrom(vault);
    assert.ok(text.length < 4096, String(text.length));
    const named = names.filter((name) => text.includes(name));
    assert.ok(named.length > 20 && named.length < 200, String(named.length));
    assert.ok(text.includes(`${200 - named.length} more`), text.slice(-200));
  } finally { await done(); }
});

test('the discover reply of 2026-07-28 carries the same instructions', async () => {
  const { vault, done } = await vaultOf(['tide-chart']);
  try {
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
    const discovered = resultOf(await handleVaultMcp({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } }, vault));
    assert.equal(String(discovered.instructions), String((await initializeReply(vault)).instructions));
  } finally { await done(); }
});
