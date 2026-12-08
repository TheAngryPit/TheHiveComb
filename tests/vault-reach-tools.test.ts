import assert from 'node:assert/strict';
import test from 'node:test';
import { handleVaultMcp } from '../src/vault/mcp.js';
import { isRecord } from './fixtures/is-record.js';
import { resultOf, vaultOf } from './fixtures/vault-reach.js';

test('tools/list marks search and load to load upfront and leaves the other tools deferred', async () => {
  const { vault, done } = await vaultOf(['alpha']);
  try {
    const reply = resultOf(await handleVaultMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, vault));
    assert.ok(Array.isArray(reply.tools));
    const tools = reply.tools.filter(isRecord);
    assert.deepEqual(tools.map((tool) => tool.name), ['search', 'describe', 'load', 'read_resource', 'catalog']);
    for (const tool of tools) {
      const always = isRecord(tool._meta) ? tool._meta['anthropic/alwaysLoad'] : undefined;
      assert.equal(always, tool.name === 'search' || tool.name === 'load' ? true : undefined, String(tool.name));
    }
  } finally { await done(); }
});
