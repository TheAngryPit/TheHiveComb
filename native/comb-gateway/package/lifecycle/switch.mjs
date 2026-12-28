import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  lstatSync,
  readlinkSync,
  symlinkSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:net';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

export function fixtureSwitch({ root, gateway, beta, blood, verify, env, token, port }) {
  const pointer = join(root, 'current'),
    lock = join(root, '.switch-lock');
  const roots = { beta, blood };
  const attempts = [];
  function guard() {
    assert.equal(realpathSync(root), root);
    assert.equal(readFileSync(join(root, '.fixture'), 'utf8'), 'synthetic\n');
    assert.equal(readFileSync(join(gateway, '.comb-native-test'), 'utf8'), 'synthetic\n');
  }
  function snapshot() {
    try {
      const s = lstatSync(pointer);
      return `${s.ino}:${readlinkSync(pointer)}`;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  function replace(target, expected) {
    guard();
    assert.equal(snapshot(), expected, 'active pointer changed');
    const next = join(lock, 'next');
    symlinkSync(target, next, 'dir');
    try {
      assert.equal(snapshot(), expected, 'active pointer changed');
      renameSync(next, pointer);
    } finally {
      rmSync(next, { force: true });
    }
  }
  async function locked(fn) {
    guard();
    mkdirSync(lock, { mode: 0o700 });
    try {
      return await fn();
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }
  async function request(p, t, method = 'ping', params = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: p,
          path: '/mcp',
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${t}`,
            connection: 'keep-alive',
          },
        },
        (res) => {
          let text = '';
          res.on('data', (b) => (text += b));
          res.on('end', () => {
            res.socket?.destroy();
            try {
              resolve({ status: res.statusCode, body: JSON.parse(text) });
            } catch (e) {
              reject(e);
            }
          });
        },
      );
      req.on('error', reject);
      req.setTimeout(10000, () => req.destroy(new Error('request timed out')));
      req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
    });
  }
  async function freePort() {
    const s = createServer();
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    const p = s.address().port;
    await new Promise((r) => s.close(r));
    return p;
  }
  async function launch(kind, p, current = false) {
    guard();
    verify(kind, roots[kind]);
    const file = current
      ? process.execPath
      : join(roots[kind], kind === 'beta' ? 'bin/thehivecomb' : 'bin/comb-gateway');
    const args = current
      ? [fileURLToPath(new URL('./launcher.mjs', import.meta.url)), root, beta, blood, gateway, String(p)]
      : ['v2', 'gateway', 'serve', '--gateway-dir', gateway, '--port', String(p), '--json'];
    const started = performance.now();
    const attempt = { kind, via: current ? 'selector' : 'direct', status: 'starting' };
    attempts.push(attempt);
    const child = spawn(file, args, { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr.resume();
    const done = once(child, 'close');
    const lines = createInterface({ input: child.stdout });
    const kill = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (e) {
        if (e.code !== 'ESRCH') throw e;
      }
    };
    const timer = setTimeout(() => {
      attempt.timedOut = true;
      kill();
    }, 12000);
    let phase = 'startup';
    try {
      const line = await lines[Symbol.asyncIterator]().next();
      assert(!line.done, 'startup failed');
      assert.equal(JSON.parse(line.value).port, p);
      phase = 'authenticated_readiness';
      const ready = await request(p, token);
      assert.equal(ready.status, 200, 'authenticated readiness failed');
      assert.deepEqual(ready.body.result, {}, 'authenticated ping failed');
      attempt.status = 'ready';
      return { child, done, kill };
    } catch (e) {
      const ended = await Promise.race([
        done.then(
          () => true,
          () => true,
        ),
        new Promise((r) => setTimeout(() => r(false), 100)),
      ]);
      if (!ended) {
        child.kill('SIGTERM');
        const graceful = await Promise.race([
          done.then(
            () => true,
            () => true,
          ),
          new Promise((r) => setTimeout(() => r(false), 6000)),
        ]);
        if (!graceful) kill();
      }
      const exit = await done.catch(() => [null, null]);
      const error = new Error(phase + ' failed');
      error.phase = phase;
      attempt.status = phase;
      error.exitCode = exit[0];
      error.signal = exit[1];
      throw error;
    } finally {
      clearTimeout(timer);
      attempt.ms = Math.round(performance.now() - started);
    }
  }
  async function stop(s) {
    s.child.kill('SIGTERM');
    const timer = setTimeout(s.kill, 6000);
    try {
      const [code] = await s.done;
      assert.equal(code, 0, 'foreground stop failed');
    } finally {
      clearTimeout(timer);
    }
  }
  async function init() {
    return locked(async () => {
      assert.equal(snapshot(), null);
      verify('beta', beta);
      replace(beta, null);
      return launch('beta', port, true);
    });
  }
  async function switchTo(kind, { failReady = false, expected, candidate = roots[kind] } = {}) {
    return locked(async () => {
      const before = snapshot();
      if (expected !== undefined) assert.equal(before, expected, 'active pointer changed');
      const previous = realpathSync(pointer);
      const old = previous === beta ? 'beta' : previous === blood ? 'blood' : null;
      assert(old);
      verify(old, previous);
      verify(kind, candidate);
      const trial = await launch(kind, await freePort());
      await stop(trial);
      verify(old, previous);
      verify(kind, roots[kind]);
      replace(roots[kind], before);
      const selected = snapshot();
      let server;
      try {
        server = await launch(kind, port, true);
        if (failReady) {
          await stop(server);
          server = undefined;
          const e = new Error('injected readiness failure');
          e.phase = 'injected_readiness';
          throw e;
        }
        return { status: 'switched', server };
      } catch (error) {
        if (server) await stop(server);
        verify(old, previous);
        replace(previous, selected);
        let restored;
        try {
          restored = await launch(old, port, true);
          return {
            status: 'restored',
            healthy: true,
            server: restored,
            reason: error.message,
            phase: error.phase,
            exitCode: error.exitCode ?? null,
            signal: error.signal ?? null,
          };
        } catch (recovery) {
          return {
            status: 'restored',
            healthy: false,
            reason: error.message,
            phase: error.phase,
            exitCode: error.exitCode ?? null,
            signal: error.signal ?? null,
            recovery: {
              phase: recovery.phase,
              exitCode: recovery.exitCode ?? null,
              signal: recovery.signal ?? null,
            },
          };
        }
      }
    });
  }
  async function restart() {
    return locked(async () => {
      const target = realpathSync(pointer);
      const kind = target === beta ? 'beta' : target === blood ? 'blood' : null;
      assert(kind);
      verify(kind, target);
      return launch(kind, port, true);
    });
  }
  return { init, switchTo, restart, stop, request, snapshot, attempts };
}
