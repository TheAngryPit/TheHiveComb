import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import os from 'node:os';

const [updater, before, after] = process.argv.slice(2).map((x) => path.resolve(x));
const { runUpdate } = await import(pathToFileURL(updater));
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'managed-proof-'));
const realFetch = globalThis.fetch;
const assets = [after, after + '.sig'];
const archiveVersion = (file) => {
  const match = /^thehivecomb-(.+)-(?:darwin-arm64|linux-x64)\.(?:tar\.gz|dmg)$/.exec(path.basename(file));
  assert.ok(match, 'Expected a versioned TheHiveComb archive');
  return match[1];
};
const beforeVersion = archiveVersion(before), afterVersion = archiveVersion(after);

const version = () =>
  execFileSync(path.join(root, 'current/bin/thehivecomb'), ['--version'], { encoding: 'utf8' }).trim();
let mode = 'ready';
const hits = [];
let probes = 0;
globalThis.fetch = async (url, options) => {
  const target = new URL(url);
  if (target.hostname === '127.0.0.1') {
    probes++;
    if (mode === 'fail-on-active' && version() === afterVersion) return Response.json({ result: {} });
    return realFetch(url, options);
  }
  if (target.hostname === 'api.github.com') {
    if (mode === 'offline') throw new Error('offline');
    return Response.json([
      {
        tag_name: 'v' + afterVersion,
        draft: false,
        prerelease: true,
        assets: assets.map((f) => ({ name: path.basename(f), state: 'uploaded' })),
      },
    ]);
  }
  assert.equal(target.hostname, 'github.com');
  const file = assets.find((f) => path.basename(f) === path.basename(target.pathname));
  assert.ok(file);
  hits.push(path.basename(file));
  const bytes = await fs.readFile(file);
  if (mode === 'corrupt' && file === after) bytes[42] ^= 1;
  return new Response(bytes);
};
async function automaticStart() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'managed-start-'));
  const registry = path.join(home, 'gateway');
  const env = { HOME: home, TMPDIR: home, PATH: process.env.PATH };
  try {
    await fs.mkdir(path.join(home, 'vault'));
    execFileSync(
      path.join(root, 'current/bin/thehivecomb'),
      [
        'v2',
        'gateway',
        'enroll',
        '--gateway-dir',
        registry,
        '--mode',
        'owner-vault',
        '--host',
        'codex',
        '--vault-root',
        path.join(home, 'vault'),
        '--json',
      ],
      { env },
    );
    const rejected = 'data:text/javascript,' + encodeURIComponent("globalThis.fetch=()=>{throw Error('offline')}");
    const child = spawn(
      process.execPath,
      [
        '--import',
        rejected,
        path.join(path.dirname(updater), 'update-launch.js'),
        '--start',
        root,
        'beta',
        registry,
        '0',
      ],
      { env, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const ended = once(child, 'close');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 20000);
    try {
      const reader = createInterface({ input: child.stdout });
      const line = await reader[Symbol.asyncIterator]().next();
      assert.equal(JSON.parse(line.value).status, 'listening');
      reader.close();
      console.log('OFFLINE_START_PASS');
    } finally {
      child.kill('SIGTERM');
      await ended;
      clearTimeout(timeout);
    }
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
}
const auto = () => runUpdate(['--auto', root, '--channel', 'beta']);
try {
  await runUpdate(['--apply', root, '--version', beforeVersion, '--archive', before]);
  assert.equal(version(), beforeVersion);
  mode = 'offline';
  await assert.rejects(auto, /offline/);
  mode = 'corrupt';
  await assert.rejects(auto, /signature_verification_failed/);
  assert.equal(version(), beforeVersion);
  mode = 'fail-on-active';
  await assert.rejects(auto, /update_health_check_failed/);
  assert.equal(version(), beforeVersion);
  assert.equal((await fs.readdir(path.join(root, 'releases'))).length, 1);
  const launch = path.join(root, 'current/bin/thehivecomb');
  const modeBits = (await fs.stat(launch)).mode;
  await fs.chmod(launch, 0o600);
  await assert.rejects(auto, /release_changed/);
  await fs.chmod(launch, modeBits);
  console.log('AUTO_RESTORED', beforeVersion);
  mode = 'ready';
  await auto();
  assert.equal(version(), afterVersion);
  await automaticStart();
  const loaded = hits.length;
  await auto();
  assert.equal(hits.length, loaded);
  await runUpdate(['--rollback', root]);
  assert.equal(version(), beforeVersion);
  await auto();
  assert.equal(hits.length, loaded);
  assert.equal(version(), beforeVersion);
  await fs.appendFile(path.join(root, 'previous', 'README.txt'), 'local change');
  await assert.rejects(runUpdate(['--rollback', root]), /release_changed/);
  assert.equal(version(), beforeVersion);
  console.log('MANAGED_PASS', process.platform, process.arch, { probes });
} finally {
  globalThis.fetch = realFetch;
  const mounts = (await fs.readdir(path.join(root, 'releases'))).map((dir) =>
    path.join(root, 'releases', dir, '.mount'),
  );
  for (const m of mounts) await assert.rejects(fs.lstat(m), { code: 'ENOENT' });
  await fs.rm(root, { recursive: true, force: true });
}
