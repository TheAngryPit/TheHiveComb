#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advisor } from '../../../dist/src/vault/advisor.js';

const root = await mkdtemp(join(tmpdir(), 'comb-advisor-proof-'));
const names = ['alpha', 'alpha-extra', 'beta'];
const sources = ['native', 'vault'];
let cases = 0;
try {
  for (let mask = 0; mask < 64; mask++) {
    const flags = [];
    const expected = new Map(names.map(name => [name, []]));
    for (const [j, source] of sources.entries()) {
      const dir = join(root, String(mask), source);
      await mkdir(dir, { recursive: true });
      flags.push('--' + source + '-root', dir);
      for (const [i, name] of names.entries()) {
        if (!(mask & (1 << (3 * j + i)))) continue;
        expected.get(name).push(source);
        await mkdir(join(dir, name));
        await writeFile(join(dir, name, 'SKILL.md'), '---\nname: '+name+'\ndescription: alpha alpha-extra beta\n---\nPrivate instructions.\n');
      }
    }
    for (const name of names) for (const prefix of ['$', '/']) {
      const query = prefix + name;
      const { candidates } = await advisor('advise', [query, ...flags]);
      const want = expected.get(name);
      assert.deepEqual(candidates.map(c => [c.name, [...c.sources].sort()]), want.length ? [[name, want]] : [], JSON.stringify({ mask, query }));
      cases++;
    }
  }
  console.log({ cases });
} finally {
  await rm(root, { recursive: true, force: true });
}
