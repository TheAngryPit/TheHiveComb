import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fakeHermesSource } from './fixtures/fake-hermes.js';
import { fakeOpenclawSource } from './fixtures/fake-openclaw.js';

for (const { command, source, args, expected } of [
  { command: 'hermes', source: fakeHermesSource, args: ['config', 'path'], expected: 'config.yaml' },
  { command: 'openclaw', source: fakeOpenclawSource, args: ['mcp', 'show'], expected: 'openclaw.json' },
]) {
  test(`${command} fixture runs under a module checkout with a local temporary folder`, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'module checkout '));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
    const bin = path.join(root, command);
    await fs.writeFile(bin, source(process.execPath), { mode: 0o700 });
    const result = spawnSync(bin, args, { cwd: root, env: { HOME: root }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(expected), result.stdout);
  });
}

test('the structure check visits the source tree in a checkout with spaces and URL characters', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'checkout #1 100% '));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const dir of ['src', 'tests', 'scripts']) await fs.mkdir(path.join(root, dir));
  const script = 'scripts/check-structure.mjs';
  await fs.copyFile(path.resolve(import.meta.dirname, '../..', script), path.join(root, script));
  const check = () => spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
  const clean = check();
  assert.equal(clean.status, 0, clean.stderr);
  await fs.writeFile(path.join(root, 'src', 'example.ts'), 'export const home = process.env.HOME;\n');
  const broken = check();
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /src\/example\.ts:1 \[one-home\]/);
});
