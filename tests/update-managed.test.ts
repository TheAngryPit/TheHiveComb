import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runManaged, startManaged } from '../src/update-managed.js';
import { probeRelease } from '../src/update-probe.js';

test('a managed install refuses an existing unmanaged directory or an ambiguous request', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-user-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  await fs.writeFile(path.join(home, 'keep'), 'user');
  await assert.rejects(runManaged(['--apply', home, '--version', '1.0.0']), /ENOENT|not_a_managed/);
  for (const args of [
    ['--apply', home, '--auto', home],
    ['--auto', home, '--channel', 'alpha'],
    ['--rollback', home, '--version', '1.0.0'],
    ['--apply', home, '--version', '1.0.0', '--version', '1.0.1'],
  ]) {
    await assert.rejects(runManaged(args), /invalid_managed/);
  }
  await assert.rejects(startManaged([home, 'stable', 'relative', '0']), /usage/);
  assert.deepEqual(await fs.readdir(home), ['keep']);
});

test('a rollback validates the previous pointer before executing any launcher', async (t) => {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comb-owned-')));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  await runManaged(['--recover', home], () => 0);
  await fs.symlink(os.tmpdir(), path.join(home, 'previous'));
  await assert.rejects(runManaged(['--rollback', home]), /switch_invalid_target/);
});

test('a non-executable launcher fails the health check even if the JS entry exists', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-launch-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  await fs.mkdir(path.join(home, 'bin'));
  await fs.mkdir(path.join(home, 'dist/src'), { recursive: true });
  await fs.writeFile(path.join(home, 'dist/src/cli.js'), 'console.log("1.0.0")');
  await fs.writeFile(path.join(home, 'bin/thehivecomb'), 'exit 0', { mode: 0o600 });
  await assert.rejects(probeRelease(home, '1.0.0'), /update_health_check_failed/);
});
