import { execFile, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

export async function probeRelease(root: string, version: string): Promise<void> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-readiness-'));
  const vault = path.join(home, 'vault');
  const skill = path.join(vault, 'check');
  const body = '---\nname: check\ndescription: Installation probe\n---\nSynthetic verification.\n';
  const common = ['--gateway-dir', path.join(home, 'gateway'), '--json'];
  const cli = path.join(root, 'bin/thehivecomb');
  const options = {
    cwd: home,
    env: { HOME: home, TMPDIR: home, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin:/usr/sbin:/sbin' },
  };
  const run = async (...args: string[]) =>
    (await promisify(execFile)(cli, args, { ...options, timeout: 15000, killSignal: 'SIGKILL' })).stdout;
  try {
    if ((await run('--version')).trim() !== version) throw new Error('update_cli_version_mismatch');
    await fs.mkdir(skill, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(skill, 'SKILL.md'), body);
    const { token } = JSON.parse(
      await run(
        'v2',
        'gateway',
        'enroll',
        ...common,
        '--mode',
        'owner-vault',
        '--host',
        'codex',
        '--vault-root',
        vault,
      ),
    );
    if (typeof token !== 'string' || !token) throw new Error('update_probe_enrollment_failed');
    const child = spawn(cli, ['v2', 'gateway', 'serve', ...common, '--port', '0'], {
      ...options,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const closed = once(child, 'close').catch(() => []);
    const reader = createInterface({ input: child.stdout });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
    try {
      const line = await reader[Symbol.asyncIterator]().next();
      if (line.done) throw new Error('update_probe_no_gateway');
      const { port, status } = JSON.parse(line.value);
      if (status !== 'listening' || !Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error('update_probe_not_listening');
      const response = await fetch('http://127.0.0.1:' + port + '/mcp', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', connection: 'close' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'load', arguments: { name: 'check' } },
        }),
      });
      const result = JSON.parse(await response.text());
      if (!response.ok || result.result?.structuredContent?.body !== body) throw new Error('update_probe_read_failed');
    } finally {
      reader.close();
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 3000);
      await closed;
      clearTimeout(force);
      clearTimeout(timer);
    }
  } catch {
    throw new Error('update_health_check_failed');
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
}
