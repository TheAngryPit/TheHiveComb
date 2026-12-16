import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionCache } from '../jev-router/reuse.mjs';

test('reuse requires identical request and scope and expires without sliding', () => {
  let time = 0;
  const cache = decisionCache(() => time);
  cache.remember('a', 'send', 1);
  time = 59999;
  assert.equal(cache.lookup('a', 'send'), 1);
  assert.equal(cache.lookup('b', 'send'), undefined);
  assert.equal(cache.lookup('a', 'do not send'), undefined);
  time++;
  assert.equal(cache.lookup('a', 'send'), undefined);
  for (let i=0; i<129; i++) cache.remember('a', String(i), i);
  assert.equal(cache.lookup('a','0'), undefined);
  assert.equal(cache.lookup('a','128'), 128);
  cache.clear();
  assert.equal(cache.lookup('a','128'), undefined);
});

test('corrections, permission changes and catalog revisions invalidate decisions', () => {
  const cache = decisionCache();
  const scope = ['principal', 'openclaw', 'permissions-v1', 'catalog-v1', 'model-v1'];
  cache.remember(scope, 'prompt', 1);
  for (const i of scope.keys()) assert.equal(cache.lookup(scope.with(i, 'changed'), 'prompt'), undefined);
  cache.clear();
  assert.equal(cache.lookup(scope, 'prompt'), undefined);
});
