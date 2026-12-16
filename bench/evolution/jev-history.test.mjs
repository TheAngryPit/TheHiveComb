import test from 'node:test';
import assert from 'node:assert/strict';
import { historyIndex,enrich,fuse } from '../jev-router/history-match.mjs';

test('history cannot introduce a hidden name or replace an existing detail',()=>{
  const base = new Set(['native']);
  assert.deepEqual(enrich(base,['hidden',1],base),base);
  const expanded = enrich(base,['vault',1],new Set(['native','vault']));
  assert.deepEqual([...expanded],['native','vault']);
  assert.equal(base.size,1);
});

test('equal historical scores abstain and empty history stays empty',()=>{
  const examples = ['one','two'].map(target=>({target,prompt:'rotate credentials'}));
  for (const data of [examples,[]]) assert.deepEqual(historyIndex(data)('rotate credentials'),[null,0]);
});

test('fusion counts each list once and respects detail budget',()=>{
  assert.deepEqual([...fuse([['a','a','b'],['b','c']],1)],['b']);
});
