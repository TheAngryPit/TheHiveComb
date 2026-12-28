import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { plistText } from '../src/gateway/autostart.js';
import { startDaemon } from './fixtures/gateway.js';
import { isRecord } from './fixtures/is-record.js';

const refusingLaunchctl = `#!/bin/sh
if [ "$1" = print ]; then exit 113; fi
if [ "$1" = bootstrap ]; then exit 5; fi
exit 2
`;

const loadedLaunchctl = `#!/bin/sh
case "$1" in
  print) [ -f "$FIXTURE_LOADED" ] || exit 113; printf 'path = %s\\nstate = running\\n' "$FIXTURE_PLIST"; exit 0 ;;
  bootout) rm -f "$FIXTURE_LOADED"; exit 0 ;;
esac
exit 2
`;

type Machine = { scratch: string; home: string; gateway: string; agents: string; port: number; label: string; env: NodeJS.ProcessEnv; bin: string };

function unusedPort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address !== null && typeof address === 'object' ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

const exists = (file: string) => fs.lstat(file).then(() => true, () => false);

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function assertExited(pid: number) {
  if (process.platform === 'linux' && alive(pid)) {
    const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
    if (/^\d+ \(.*\) Z /s.test(stat)) return;
  }
  assert.equal(alive(pid), false);
}

async function cleanMachine(t: TestContext, launchctl = refusingLaunchctl, cleanupPid = true): Promise<Machine> {
  const scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'stop-')));
  const home = path.join(scratch, 'home');
  const bin = path.join(scratch, 'bin');
  await fs.mkdir(bin, { recursive: true });
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(path.join(bin, 'launchctl'), launchctl, { mode: 0o700 });
  const machine: Machine = {
    scratch, home, bin,
    gateway: path.join(home, '.theangryskills', 'gateway'),
    agents: path.join(home, 'Library', 'LaunchAgents'),
    port: await unusedPort(),
    label: `com.theangryskills.gateway.${path.basename(scratch)}`,
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, FIXTURE_LOADED: path.join(scratch, 'loaded'), FIXTURE_PLIST: path.join(home, 'Library', 'LaunchAgents', `com.theangryskills.gateway.${path.basename(scratch)}.plist`) },
  };
  t.after(async () => {
    const pid = Number(await fs.readFile(path.join(machine.gateway, 'init-gateway.pid'), 'utf8').catch(() => ''));
    if (cleanupPid && Number.isInteger(pid) && pid > 0) { try { process.kill(pid); } catch { } }
    await fs.rm(scratch, { recursive: true, force: true });
  });
  return machine;
}

function cli(machine: Machine, args: string[]) {
  const child = spawnSync(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), ...args], { cwd: machine.scratch, encoding: 'utf8', timeout: 60_000, env: machine.env });
  const body: unknown = child.stdout.trim() === '' ? null : JSON.parse(child.stdout.trim().split('\n')[0] ?? '');
  assert.ok(isRecord(body), child.stdout + child.stderr);
  return { exit: child.status, body };
}

const startedInBackground = (machine: Machine) => cli(machine, ['init', '--hosts', 'none', '--gateway-dir', machine.gateway, '--port', String(machine.port),
  '--label', machine.label, '--launch-agents-dir', machine.agents, '--json']);
const stop = (machine: Machine) => cli(machine, ['v2', 'gateway', 'stop', '--gateway-dir', machine.gateway, '--label', machine.label, '--launch-agents-dir', machine.agents, '--json']);

test('stop ends a gateway that init started in the background, and a second stop finds nothing to do', async (t) => {
  const machine = await cleanMachine(t);
  const started = startedInBackground(machine);
  assert.equal(isRecord(started.body.gateway) ? started.body.gateway.mode : null, 'background', JSON.stringify(started.body));
  assert.equal(await answers(machine.port), true);
  const pid = Number((await fs.readFile(path.join(machine.gateway, 'init-gateway.pid'), 'utf8')).trim());

  const first = stop(machine);
  assert.equal(first.exit, 0, JSON.stringify(first.body));
  assert.equal(first.body.reason, 'gateway_stopped');
  assert.deepEqual(first.body.background, { state: 'stopped', pid });
  assert.equal(await answers(machine.port), false, 'the port is free again');
  await assertExited(pid);
  assert.equal(await exists(path.join(machine.gateway, 'init-gateway.pid')), false);

  const second = stop(machine);
  assert.equal(second.exit, 0, JSON.stringify(second.body));
  assert.equal(second.body.reason, 'nothing_to_stop');
});

const stopVia = (machine: Machine, gatewayDir: string) => cli(machine, ['v2', 'gateway', 'stop', '--gateway-dir', gatewayDir, '--label', machine.label, '--launch-agents-dir', machine.agents, '--json']);

test('stop ends a gateway that init started through another spelling of the same folder', async (t) => {
  const machine = await cleanMachine(t);
  const started = startedInBackground(machine);
  assert.equal(isRecord(started.body.gateway) ? started.body.gateway.mode : null, 'background', JSON.stringify(started.body));
  const pid = Number((await fs.readFile(path.join(machine.gateway, 'init-gateway.pid'), 'utf8')).trim());
  t.after(() => { try { process.kill(pid); } catch { } });
  const homeLink = path.join(machine.scratch, 'home-link');
  await fs.symlink(machine.home, homeLink);

  const result = stopVia(machine, path.join(homeLink, '.theangryskills', 'gateway'));
  assert.equal(result.exit, 0, JSON.stringify(result.body));
  assert.equal(result.body.reason, 'gateway_stopped', JSON.stringify(result.body));
  assert.equal(await answers(machine.port), false, 'the port is free again');
  await assertExited(pid);
});

test('stop succeeds after the gateway exits even while its parent has not reaped it', { skip: process.platform !== 'linux' }, async (t) => {
  const machine = await cleanMachine(t);
  await fs.mkdir(machine.gateway, { recursive: true, mode: 0o700 });
  const { child, port } = await startDaemon(machine.gateway);
  t.after(() => { child.kill(); });
  const pid = child.pid;
  assert.ok(pid);
  await fs.writeFile(path.join(machine.gateway, 'init-gateway.pid'), `${pid}\n`, { mode: 0o600 });
  const result = stop(machine);
  assert.equal(result.body.reason, 'gateway_stopped', JSON.stringify(result.body));
  await assertExited(pid);
  assert.equal(await answers(port), false);
  assert.equal(await exists(path.join(machine.gateway, 'init-gateway.pid')), false);
  assert.equal(stop(machine).body.reason, 'nothing_to_stop');
});

test('stop leaves a gateway of another folder running and keeps the pid file that names it', async (t) => {
  const machine = await cleanMachine(t);
  await fs.mkdir(machine.gateway, { recursive: true, mode: 0o700 });
  const other = path.join(machine.scratch, 'other-gateway');
  const lookalike = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'v2', 'gateway', 'serve', '--gateway-dir', other, '--port', '1'], { stdio: 'ignore' });
  t.after(() => { lookalike.kill(); });
  const pid = lookalike.pid;
  assert.ok(pid !== undefined);
  await fs.writeFile(path.join(machine.gateway, 'init-gateway.pid'), `${pid}\n`, { mode: 0o600 });

  const result = stop(machine);
  assert.equal(result.exit, 0, JSON.stringify(result.body));
  assert.deepEqual(result.body.background, { state: 'not_ours', pid });
  assert.equal(alive(pid), true, 'the other gateway is still running');
  assert.equal(await exists(path.join(machine.gateway, 'init-gateway.pid')), true, 'the pid file stays');
});

test('stop ends a process whose command line is our exact serve command', async (t) => {
  const machine = await cleanMachine(t);
  await fs.mkdir(machine.gateway, { recursive: true, mode: 0o700 });
  const ours = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'v2', 'gateway', 'serve', '--gateway-dir', machine.gateway, '--port', '1'], { stdio: 'ignore' });
  t.after(() => { ours.kill(); });
  const exited = new Promise((resolve) => ours.once('exit', resolve));
  const pid = ours.pid;
  assert.ok(pid !== undefined);
  await fs.writeFile(path.join(machine.gateway, 'init-gateway.pid'), `${pid}\n`, { mode: 0o600 });

  const child = await new Promise<{ stdout: string }>((resolve) => {
    execFile(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'v2', 'gateway', 'stop', '--gateway-dir', machine.gateway, '--label', machine.label, '--launch-agents-dir', machine.agents, '--json'],
      { cwd: machine.scratch, encoding: 'utf8', timeout: 60_000, env: machine.env }, (_error, stdout) => resolve({ stdout }));
  });
  const body: unknown = JSON.parse(child.stdout.trim().split('\n')[0] ?? '');
  assert.ok(isRecord(body), child.stdout);
  assert.equal(body.reason, 'gateway_stopped', JSON.stringify(body));
  await exited;
  assert.equal(alive(pid), false, 'our gateway is gone');
  assert.equal(await exists(path.join(machine.gateway, 'init-gateway.pid')), false);
});

test('stop recognizes an explicit engine before the gateway path', async (t) => {
  const machine = await cleanMachine(t);
  await fs.mkdir(machine.gateway, { recursive: true, mode: 0o700 });
  const ours = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'v2', 'gateway', 'serve', '--engine', 'node', '--gateway-dir', machine.gateway, '--json', '--port', '1'], { stdio: 'ignore' });
  t.after(() => { ours.kill(); });
  const exited = new Promise((resolve) => ours.once('exit', resolve));
  const pid = ours.pid;
  assert.ok(pid !== undefined);
  await fs.writeFile(path.join(machine.gateway, 'init-gateway.pid'), `${pid}\n`, { mode: 0o600 });
  const child = await new Promise<{ stdout: string }>((resolve) => {
    execFile(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'v2', 'gateway', 'stop', '--gateway-dir', machine.gateway, '--label', machine.label, '--launch-agents-dir', machine.agents, '--json'],
      { cwd: machine.scratch, encoding: 'utf8', timeout: 60_000, env: machine.env }, (_error, stdout) => resolve({ stdout }));
  });
  const body: unknown = JSON.parse(child.stdout.trim().split('\n')[0] ?? '');
  assert.ok(isRecord(body), child.stdout);
  assert.equal(body.reason, 'gateway_stopped', JSON.stringify(body));
  await exited;
  assert.equal(alive(pid), false);
  assert.equal(await exists(path.join(machine.gateway, 'init-gateway.pid')), false);
});

test('stop answers unavailable and keeps the pid file when it cannot read the command line of the process', { skip: process.platform !== 'linux' }, async (t) => {
  const machine = await cleanMachine(t, refusingLaunchctl, false);
  await fs.mkdir(machine.gateway, { recursive: true, mode: 0o700 });
  const parent = spawn('python3', ['-I', '-B', '-c', `
import os, sys
pid = os.fork()
if pid == 0:
    os._exit(0)
os.waitid(os.P_PID, pid, os.WEXITED | os.WNOWAIT)
print(pid, flush=True)
sys.stdin.read()
os.waitpid(pid, 0)
`], { stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = new Promise<number | null>((resolve) => parent.once('close', resolve));
  let exitCode: number | null = null;
  let stderr = '';
  parent.stderr.on('data', (chunk) => { stderr += String(chunk); });
  parent.stdin.on('error', () => {});
  try {
    const printed = await new Promise<string>((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('zombie fixture readiness timed out')), 10_000);
      parent.once('error', (error) => { clearTimeout(timer); reject(error); });
      parent.once('close', () => { clearTimeout(timer); reject(new Error(`zombie fixture exited before readiness: ${stderr}`)); });
      parent.stdout.on('data', (chunk) => {
        output += String(chunk);
        if (output.includes('\n')) { clearTimeout(timer); resolve(output.split('\n')[0] ?? ''); }
      });
    });
    const pid = Number(printed.trim());
    assert.ok(Number.isInteger(pid) && pid > 1, printed);
    assert.equal(await fs.readFile(`/proc/${pid}/cmdline`, 'utf8'), '', 'a defunct process has no command line to read');
    await fs.writeFile(path.join(machine.gateway, 'init-gateway.pid'), `${pid}\n`, { mode: 0o600 });

    const result = stop(machine);
    assert.equal(result.body.status, 'unavailable', JSON.stringify(result.body));
    assert.equal(result.body.reason, 'process_identity_unreadable');
    assert.deepEqual(result.body.background, { state: 'unverifiable', pid });
    assert.equal(await exists(path.join(machine.gateway, 'init-gateway.pid')), true, 'the pid file stays');
  } finally {
    try {
      await fs.rm(path.join(machine.gateway, 'init-gateway.pid'), { force: true });
    } finally {
      parent.stdin.end();
      const timer = setTimeout(() => parent.kill('SIGKILL'), 10_000);
      exitCode = await exited;
      clearTimeout(timer);
    }
  }
  assert.equal(exitCode, 0, stderr);
});

test('stop never signals a process that is not our gateway, even if the pid file names it', async (t) => {
  const machine = await cleanMachine(t);
  await fs.mkdir(machine.gateway, { recursive: true, mode: 0o700 });
  const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => { stranger.kill(); });
  const pid = stranger.pid;
  assert.ok(pid !== undefined);
  await fs.writeFile(path.join(machine.gateway, 'init-gateway.pid'), `${pid}\n`, { mode: 0o600 });

  const result = stop(machine);
  assert.equal(result.exit, 0, JSON.stringify(result.body));
  assert.equal(result.body.reason, 'nothing_to_stop');
  assert.deepEqual(result.body.background, { state: 'not_ours', pid });
  assert.equal(alive(pid), true, 'the other program is still running');
  assert.equal(await exists(path.join(machine.gateway, 'init-gateway.pid')), false, 'the stale pid file is gone');
});

test('stop also unloads the login agent when launchd has it', { skip: process.platform !== 'darwin' }, async (t) => {
  const machine = await cleanMachine(t, loadedLaunchctl);
  const plist = path.join(machine.agents, `${machine.label}.plist`);
  await fs.mkdir(machine.agents, { recursive: true });
  await fs.mkdir(machine.gateway, { recursive: true, mode: 0o700 });
  await fs.writeFile(plist, plistText({ label: machine.label, args: [process.execPath, 'cli.js', 'v2', 'gateway', 'serve'], gatewayDir: machine.gateway }));
  await fs.writeFile(path.join(machine.scratch, 'loaded'), '');

  const result = stop(machine);
  assert.equal(result.exit, 0, JSON.stringify(result.body));
  assert.equal(result.body.reason, 'gateway_stopped');
  assert.equal(isRecord(result.body.autostart) ? result.body.autostart.reason : null, 'autostart_disabled');
  assert.equal(await exists(plist), false, 'the login agent file is gone');
  assert.equal(await exists(path.join(machine.scratch, 'loaded')), false, 'launchd no longer has the job');
});

test('a confirmed exit is final even if the pid becomes visible again', async () => {
  const { waitForExit } = await import('../src/gateway/stop.js');
  let checks = 0;
  assert.equal(await waitForExit(async () => ++checks === 2), true);
  assert.equal(checks, 2);
});
