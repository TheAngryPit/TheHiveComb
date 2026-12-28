import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

export function pinned(beta, blood, proofPath) {
  const roots = { beta: realpathSync(beta), blood: realpathSync(blood) };
  const pins = JSON.parse(readFileSync(proofPath, 'utf8'));
  for (const [kind, cli] of [
    ['beta', 'bin/thehivecomb'],
    ['blood', 'bin/comb-gateway'],
  ]) {
    assert.match(pins[kind]?.[cli], /^[a-f0-9]{64}$/, 'missing reference hash');
  }
  return function verify(kind, dir) {
    assert(Object.hasOwn(roots, kind));
    assert.equal(realpathSync(dir), roots[kind], 'candidate changed');
    const expected = pins[kind],
      seen = new Set();
    function walk(parent) {
      for (const name of readdirSync(join(dir, parent))) {
        const file = join(parent, name),
          path = join(dir, file);
        const st = lstatSync(path);
        if (st.isDirectory()) {
          walk(file);
          continue;
        }
        assert(st.isFile() && Object.hasOwn(expected, file), 'runtime changed');
        const actual = createHash('sha256').update(readFileSync(path)).digest('hex');
        assert.equal(actual, expected[file], 'runtime changed: ' + file);
        seen.add(file);
      }
    }
    walk('');
    assert.equal(seen.size, Object.keys(expected).length, 'runtime changed');
  };
}
