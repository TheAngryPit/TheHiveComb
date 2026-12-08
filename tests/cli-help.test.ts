import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const run = (args: string[]) => spawnSync(process.execPath, ['dist/src/cli.js', ...args], { encoding: 'utf8' });

for (const flag of ['--help', '-h', 'help']) {
  test(`thehivecomb ${flag} prints usage naming init and the gateway commands, and succeeds`, () => {
    const reply = run([flag]);
    assert.equal(reply.status, 0, reply.stderr);
    assert.match(reply.stdout, /^Usage: thehivecomb /m);
    for (const command of ['init', 'v2 gateway', 'inventory']) assert.ok(reply.stdout.includes(command), `${command} missing from:\n${reply.stdout}`);
  });
}

test('thehivecomb with no command prints usage and fails', () => {
  const reply = run([]);
  assert.equal(reply.status, 2);
  assert.match(reply.stderr, /Usage: thehivecomb /);
});

for (const args of [['v2', 'gateway'], ['v2', 'gateway', '--help']]) {
  test(`thehivecomb ${args.join(' ')} prints the gateway's main operations`, () => {
    const reply = run(args);
    assert.equal(reply.status, args.includes('--help') ? 0 : 2, reply.stdout);
    for (const operation of ['serve', 'autostart', 'install', 'uninstall', 'enroll']) assert.match(reply.stdout, new RegExp(`v2 gateway ${operation}\\b`), reply.stdout);
  });
}
