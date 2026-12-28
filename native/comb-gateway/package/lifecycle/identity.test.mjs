import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, writeFileSync, symlinkSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { pinned } from './identity.mjs';

using fixture = mkdtempDisposableSync(join(tmpdir(), 'comb-ident-'));
const root = fixture.path,
  beta = join(root, 'beta'),
  blood = join(root, 'blood');
const proof = join(root, 'proof.json');
function populate(dir, files) {
  return Object.fromEntries(
    files.map((name) => {
      const path = join(dir, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, name);
      return [name, createHash('sha256').update(name).digest('hex')];
    }),
  );
}
const expected = {
  beta: populate(beta, ['bin/thehivecomb', 'dist/src/cli.js']),
  blood: populate(blood, ['bin/comb-gateway', 'libexec/comb-gateway', 'lib/a.so']),
};
writeFileSync(proof, JSON.stringify(expected));
const verify = pinned(beta, blood, proof);
verify('beta', beta);
verify('blood', blood);
assert.throws(() => verify('blood', beta));
for (const [kind, dir, name] of [
  ['beta', beta, 'dist/src/cli.js'],
  ['blood', blood, 'libexec/comb-gateway'],
  ['blood', blood, 'lib/a.so'],
]) {
  writeFileSync(join(dir, name), 'changed');
  assert.throws(() => verify(kind, dir), /changed/);
  writeFileSync(join(dir, name), name);
  verify(kind, dir);
}
writeFileSync(join(blood, 'extra'), 'unexpected');
assert.throws(() => verify('blood', blood), /changed/);
renameSync(join(blood, 'extra'), join(root, 'other'));
renameSync(join(blood, 'lib/a.so'), join(root, 'same-data'));
assert.throws(() => verify('blood', blood), /changed/);
symlinkSync(join(root, 'same-data'), join(blood, 'lib/a.so'));
assert.throws(() => verify('blood', blood), /changed/);
console.log('PASS: expected paths, altered programs, library, extra, missing and symlink');
