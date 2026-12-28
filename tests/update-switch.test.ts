import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { recoverSwitch, switchRelease } from '../src/update-switch.js';

async function setup() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comb-switch-')));
  const a = path.join(root, 'releases/a/thehivecomb');
  const b = path.join(root, 'releases/b/thehivecomb');
  const c = path.join(root, 'releases/c/thehivecomb');
  for (const item of [a, b, c]) await fs.mkdir(item, { recursive: true, mode: 0o700 });
  return { root, a, b, c };
}

async function cleanup(root: string) {
  await fs.rm(root, { recursive: true, force: true });
}
async function read(root: string, name: string): Promise<string | null> {
  try {
    return await fs.readlink(path.join(root, name));
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return null;
    throw e;
  }
}

test('initial install, upgrade and rollback retain both releases', async () => {
  const { root, a, b } = await setup();
  try {
    assert.deepEqual(await switchRelease(root, a, async () => {}, null), { current: a, previous: null });
    assert.deepEqual(await switchRelease(root, b, async () => {}, a), { current: b, previous: a });
    assert.deepEqual(await switchRelease(root, 'rollback', async () => {}, b), { current: a, previous: b });
    assert.equal(await read(root, 'current'), a);
    assert.equal(await read(root, 'previous'), b);
    assert.equal((await fs.stat(a)).isDirectory(), true);
    assert.equal((await fs.stat(b)).isDirectory(), true);
  } finally {
    await cleanup(root);
  }
});

test('failed health check restores current and previous without deleting releases', async () => {
  const { root, a, b, c } = await setup();
  try {
    await switchRelease(root, a, async () => {});
    await switchRelease(root, b, async () => {});
    await assert.rejects(
      switchRelease(root, c, async () => {
        throw new Error('health_failure');
      }),
      /health_failure/,
    );
    assert.equal(await read(root, 'current'), b);
    assert.equal(await read(root, 'previous'), a);
    assert.deepEqual((await fs.readdir(root)).sort(), ['current', 'previous', 'releases']);
  } finally {
    await cleanup(root);
  }
});

test('concurrent calls and stale plans cannot switch the active version', async () => {
  const { root, a, b, c } = await setup();
  try {
    await switchRelease(root, a, async () => {});
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = switchRelease(
      root,
      b,
      async () => {
        entered();
        await gate;
      },
      a,
    );
    await ready;
    await assert.rejects(
      switchRelease(root, c, async () => {}),
      /switch_busy/,
    );
    release();
    await running;
    await assert.rejects(
      switchRelease(root, c, async () => {}, a),
      /switch_stale_plan/,
    );
    assert.equal(await read(root, 'current'), b);
  } finally {
    await cleanup(root);
  }
});

test('interruption rolls back a started switch before the next operation', async () => {
  const { root, a, b } = await setup();
  try {
    await switchRelease(root, a, async () => {});
    const module = new URL('../src/update-switch.js', import.meta.url).href;
    const script = `import {switchRelease} from ${JSON.stringify(module)}; await switchRelease(process.argv[1],process.argv[2], async()=>{console.log("ready");await new Promise(()=>{})});`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, root, b], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('timeout'));
      }, 10_000);
      child.stdout.once('data', () => {
        clearTimeout(timer);
        resolve();
      });
      child.once('exit', () => {
        clearTimeout(timer);
        reject(new Error('child_ended'));
      });
    });
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill('SIGKILL');
    await exited;
    assert.equal(await read(root, 'current'), b);
    await recoverSwitch(root);
    assert.equal(await read(root, 'current'), a);
    assert.equal(await read(root, 'previous'), null);
    assert.deepEqual((await fs.readdir(root)).sort(), ['current', 'releases']);
  } finally {
    await cleanup(root);
  }
});

test('invalid targets and non-owned pointer changes fail closed', async () => {
  const { root, a, b, c } = await setup();
  try {
    await switchRelease(root, a, async () => {});
    await assert.rejects(
      switchRelease(root, path.dirname(root), async () => {}),
      /switch_invalid_target/,
    );
    await assert.rejects(
      switchRelease(root, b, async () => {
        await fs.unlink(path.join(root, 'current'));
        await fs.symlink(c, path.join(root, 'current'));
        throw new Error('health_failure');
      }),
      /switch_recovery_conflict/,
    );
    assert.equal(await read(root, 'current'), c);
    await assert.rejects(recoverSwitch(root), /switch_recovery_conflict/);
    assert.equal(await read(root, 'current'), c);
    assert.equal((await fs.stat(path.join(root, '.switch-journal.json'))).isFile(), true);
  } finally {
    await cleanup(root);
  }
});

test('ambiguous lock is preserved and no version is changed', async () => {
  const { root, a, b } = await setup();
  try {
    await switchRelease(root, a, async () => {});
    await fs.mkdir(path.join(root, '.switch-lock'), { mode: 0o700 });
    await assert.rejects(
      switchRelease(root, b, async () => {}),
      /switch_lock_unverifiable/,
    );
    assert.equal(await read(root, 'current'), a);
    assert.equal((await fs.stat(path.join(root, '.switch-lock'))).isDirectory(), true);
  } finally {
    await cleanup(root);
  }
});

test('a changed journal is preserved along with the current pointer', async () => {
  const { root, a, b, c } = await setup();
  try {
    await switchRelease(root, a, async () => {});
    await assert.rejects(
      switchRelease(root, b, async () => {
        await fs.writeFile(
          path.join(root, '.switch-journal.json'),
          JSON.stringify({ format: 1, from: c, to: b, previous: null }),
        );
      }),
      /switch_journal_changed/,
    );
    assert.equal(await read(root, 'current'), b);
    assert.match(await fs.readFile(path.join(root, '.switch-journal.json'), 'utf8'), /releases\/c/);
  } finally {
    await cleanup(root);
  }
});

test('foreign pointers and symlinked release directories are refused', async () => {
  const { root, a, b } = await setup();
  try {
    await fs.symlink('/tmp', path.join(root, 'current'));
    await assert.rejects(
      switchRelease(root, a, async () => {}),
      /switch_invalid_target/,
    );
    assert.equal(await fs.readlink(path.join(root, 'current')), '/tmp');
    await fs.unlink(path.join(root, 'current'));
    await fs.rename(b, path.join(root, 'releases/b/elsewhere'));
    await fs.symlink(path.join(root, 'releases/b/elsewhere'), b);
    await assert.rejects(
      switchRelease(root, b, async () => {}),
      /switch_invalid_target/,
    );
  } finally {
    await cleanup(root);
  }
});
