import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHook } from './hook.mjs';

test('Roam does not infer a grant from a callable MCP tool', async () => {
  let accessed = false; const beforeRequest = createHook(() => undefined);
  const api = {
    conversationId: 'approved',
    taskId: 'task',
    agent: async () => { accessed = true; return { callable: [{ name: 'mcp__thehivecomb__load', thing: 'another-server' }] }; },
    entries: async () => { accessed = true; throw Error('unexpected history read'); },
    memo: async () => { accessed = true; throw Error('unexpected memo write'); },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { accessed = true; throw Error('unexpected gateway call'); };
  try {
    assert.equal(await beforeRequest({ messages: [{ role: 'user', content: 'test' }] }, api, {}), undefined);
    assert.equal(accessed, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
