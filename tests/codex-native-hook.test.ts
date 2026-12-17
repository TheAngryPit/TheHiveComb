import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { codexPromptHook } from '../src/gateway/router-skill.js';

test('native command uses installed binary and falls back when absent or failing', () => {
  using scratch = mkdtempDisposableSync(path.join(tmpdir(), 'comb-native-command-'));
  const dir = scratch.path;
  const binary = path.join(dir, 'native hook');
  const script = path.join(dir, 'node hook.mjs');
  writeFileSync(script, 'console.log("node fallback")\n');
  writeFileSync(binary, '#!/bin/sh\nprintf "native hook\\n"\n');
  chmodSync(binary, 0o700);
  const makeHook = () => codexPromptHook('theangry-skills', { url: 'http://127.0.0.1:1234/mcp', tokenFile: path.join(dir, 'token'), nodePath: process.execPath }, script, { binary, port: 1234, sha256: createHash("sha256").update(readFileSync(binary)).digest("hex") });
  let hook = makeHook();
  const run = () => spawnSync('/bin/sh', ['-c', hook.command], { encoding: 'utf8' });
  assert.equal(run().stdout, 'native hook\n');
  chmodSync(binary, 0o600);
  assert.equal(run().stdout, 'node fallback\n');
  chmodSync(binary, 0o700);
  writeFileSync(binary, '#!/bin/sh\nexit 1\n');
  assert.equal(run().stdout, 'node fallback\n');
  hook = makeHook();
  const result = run();
  assert.equal(result.status, 0);
  assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /Skill vault/);
});

test('replacement after hashing cannot change the approved executable', () => {
  using scratch = mkdtempDisposableSync(path.join(tmpdir(), 'comb-native-race-'));
  const binary = path.join(scratch.path, 'original');
  const verifier = path.join(scratch.path, 'verify');
  writeFileSync(binary, '#!/bin/sh\necho approved\n', { mode: 0o700 });
  writeFileSync(verifier, `#!/bin/sh
/usr/bin/openssl "$@" || exit 1
printf '#!/bin/sh\\necho replacement\\n' > "$0.replacement"
mv "$0.replacement" "${binary}"
chmod 700 "${binary}"
`, { mode: 0o700 });
  const sha256 = createHash('sha256').update(readFileSync(binary)).digest('hex');
  const hook = codexPromptHook('theangry-skills', {
    url: 'http://127.0.0.1:1234/mcp', tokenFile: path.join(scratch.path, 'token'), nodePath: process.execPath,
  }, path.join(scratch.path, 'missing.mjs'), { binary, port: 1234, sha256 });
  const command = hook.command.replace('/usr/bin/openssl', verifier);
  const result = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8' });
  assert.match(readFileSync(binary, 'utf8'), /replacement/);
  assert.equal(result.stdout, 'approved\n');
});
