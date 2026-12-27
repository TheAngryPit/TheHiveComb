#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { OwnerVault } from '../../../dist/src/vault/skills.js';
import { handleVaultMcp } from '../../../dist/src/vault/mcp.js';

const root = new URL('../../../bench/suite/v2/skills/', import.meta.url);
const names = ['profile-slow-endpoint', 'write-release-notes'];
const bodies = await Promise.all(names.map(name => readFile(new URL(name + '/SKILL.md', root), 'utf8')));
const vault = new OwnerVault(fileURLToPath(root));
await vault.refresh();
const handles = names.map(name => vault.all().find(skill => skill.name === name).handle);

async function check(dispatch) {
  let calls = 0;
  for (let before = 0; before < 4; before++) {
    for (let after = 0; after < 4; after++) {
      for (const [i, name] of names.entries()) {
        for (const args of [{ name }, { name: '$' + name }, { name: '/' + name }, { handle: handles[i] }]) {
          for (const scope of [before, after]) {
            const uses = [];
            const allow = skill => names.some((n, j) => n === skill.name && Boolean(scope & (1 << j)));
            const request = { jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name: 'load', arguments: args } };
            const response = await dispatch(request, vault, use => uses.push(use), { allow });
            const result = response.result.structuredContent;
            const context = JSON.stringify({ before, after, scope, args });
            if ((scope & (1 << i)) !== 0) {
              assert.equal(result.status, 'ok', context);
              assert.equal(result.body, bodies[i], context);
              assert.deepEqual(uses.map(u => [u.op, u.folder]), [['load', name]], context);
            } else {
              assert.equal(result.status, 'not_found', context);
              assert.equal(result.body, undefined, context);
              assert.deepEqual(uses, [], context);
            }
          }
        }
      }
    }
  }
  return calls;
}

const file = new URL('../../../dist/src/vault/mcp.js', import.meta.url);
const source = await readFile(file, 'utf8');
const guard = 'const allow = options.allow ?? everything;';
assert.equal(source.split(guard).length, 2, 'Review mutation site after source change');
const changed = source.replace(guard, 'const allow = everything;')
  .replace(/from "(\.{1,2}\/[^"]+)"/g, (_, path) => 'from "' + new URL(path, file).href + '"');
const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
console.log('baseline', await check(handleVaultMcp));
await assert.rejects(check(mutant.handleVaultMcp), error => {
  if (error.code !== 'ERR_ASSERTION' || error.actual !== 'ok' || error.expected !== 'not_found') return false;
  console.log('caught unauthorized load', error.message.split('\n')[0]);
  return true;
});
console.log('restored', await check(handleVaultMcp));
