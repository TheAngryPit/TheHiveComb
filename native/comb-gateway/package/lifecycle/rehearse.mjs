import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pinned } from './identity.mjs';
import { fixtureSwitch } from './switch.mjs';

const [betaArg, bloodArg, proofPath, ...extra] = process.argv.slice(2);
assert(
  betaArg && bloodArg && proofPath && !extra.length && [betaArg, bloodArg, proofPath].every(isAbsolute),
  'three absolute paths required',
);
const beta = realpathSync(betaArg),
  blood = realpathSync(bloodArg);
assert.notEqual(beta, blood);
const verify = pinned(beta, blood, proofPath);
const betaCli = join(beta, 'bin/thehivecomb'),
  bloodCli = join(blood, 'bin/comb-gateway');
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const hashes = { beta: hash(betaCli), blood: hash(bloodCli) };
const root = realpathSync(mkdtempSync(join(tmpdir(), 'comb-switch-')));
const marker = join(root, '.fixture');
writeFileSync(marker, 'synthetic\n', { mode: 0o600 });
const gateway = join(root, 'gateway'),
  vault = join(root, 'vault'),
  pointer = join(root, 'current');
mkdirSync(gateway, { mode: 0o700 });
mkdirSync(vault, { mode: 0o700 });
writeFileSync(join(gateway, '.comb-native-test'), 'synthetic\n', { mode: 0o600 });
const env = { PATH: process.env.PATH, HOME: root, TMPDIR: root, LANG: 'en_US.UTF-8' };
let server, switcher, occupied;
function checkFixture() {
  assert.equal(readFileSync(marker, 'utf8'), 'synthetic\n');
  assert.equal(realpathSync(root), root);
}
function cli(args) {
  const result = spawnSync(betaCli, ['v2', 'gateway', ...args, '--json'], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(result.status, 0, 'packaged CLI failed');
  return JSON.parse(result.stdout);
}
async function port() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
function count() {
  const db = new DatabaseSync(join(gateway, 'usage.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    return db.prepare("SELECT count(*) n FROM skill_use WHERE op='load'").get().n;
  } finally {
    db.close();
  }
}
let request;
async function load(p, token, name, expected) {
  const result = await request(p, token, 'tools/call', { name: 'load', arguments: { name } });
  assert.equal(result.status, 200);
  assert.equal(result.body.result.structuredContent.body, expected);
}
const body = (text) => `---\nname: alpha\ndescription: Synthetic lifecycle fixture\n---\n${text}\n`;
try {
  mkdirSync(join(vault, 'alpha'));
  const skill = join(vault, 'alpha/SKILL.md');
  writeFileSync(skill, body('first'));
  mkdirSync(join(vault, 'bravo'));
  const second = '---\nname: bravo\ndescription: A different synthetic skill\n---\nsecond\n';
  writeFileSync(join(vault, 'bravo/SKILL.md'), second);
  verify('beta', beta);
  verify('blood', blood);
  const enrolled = cli([
    'enroll',
    '--gateway-dir',
    gateway,
    '--mode',
    'owner-vault',
    '--host',
    'claude',
    '--vault-root',
    vault,
  ]);
  assert(enrolled.token && enrolled.harness_id);
  const revoked = cli([
    'enroll',
    '--gateway-dir',
    gateway,
    '--mode',
    'owner-vault',
    '--host',
    'codex',
    '--vault-root',
    vault,
  ]);
  assert(revoked.token && revoked.harness_id);
  const tokenFile = join(root, 'openclaw-token'),
    config = join(gateway, 'preload.json');
  writeFileSync(tokenFile, enrolled.token, { mode: 0o600 });
  const settings = {
    provider: 'typesafe',
    model: 'jev-1.16.0',
    progressive: true,
    base_url: 'http://127.0.0.1:1',
    key_file: join(root, 'fixture.key'),
  };
  writeFileSync(settings.key_file, 'fixture-only', { mode: 0o600 });
  writeFileSync(config, JSON.stringify(settings), { mode: 0o600 });
  const initial = hash(config);
  const p = await port();
  const sw = (switcher = fixtureSwitch({
    root,
    gateway,
    beta,
    blood,
    verify,
    env,
    token: enrolled.token,
    port: p,
  }));
  const { stop } = sw;
  request = sw.request;
  server = await sw.init();
  await load(p, enrolled.token, 'alpha', body('first'));
  await stop(server);
  server = undefined;
  assert.equal(count(), 1);
  const corrupt = join(root, 'corrupt');
  mkdirSync(join(corrupt, 'bin'), { recursive: true });
  writeFileSync(join(corrupt, 'bin/comb-gateway'), 'corrupt');
  await assert.rejects(sw.switchTo('blood', { candidate: corrupt }), /candidate changed/);
  assert.equal(realpathSync(pointer), beta);
  mkdirSync(join(root, '.switch-lock'));
  await assert.rejects(sw.switchTo('blood'), { code: 'EEXIST' });
  rmSync(join(root, '.switch-lock'), { recursive: true });
  assert.equal(realpathSync(pointer), beta);
  const failed = await sw.switchTo('blood', { failReady: true });
  server = failed.server;
  assert.equal(failed.status, 'restored');
  assert.equal(failed.healthy, true);
  assert.equal(failed.reason, 'injected readiness failure');
  assert.equal(realpathSync(pointer), beta);
  await stop(server);
  server = undefined;
  occupied = createServer();
  occupied.listen(p, '127.0.0.1');
  await once(occupied, 'listening');
  const busy = await sw.switchTo('blood');
  server = busy.server;
  assert.equal(busy.status, 'restored');
  assert.equal(busy.healthy, false);
  assert.equal(busy.phase, 'startup');
  assert.equal(busy.exitCode, 1);
  assert.equal(busy.recovery.exitCode, 1);
  assert.equal(busy.recovery.phase, 'startup');
  assert.equal(realpathSync(pointer), beta);
  await new Promise((r) => occupied.close(r));
  server = await sw.restart();
  assert.equal((await request(p, enrolled.token)).status, 200);
  await stop(server);
  server = undefined;
  const stale = sw.snapshot();
  let result = await sw.switchTo('blood');
  server = result.server;
  assert.equal(result.status, 'switched');
  await stop(server);
  server = undefined;
  await assert.rejects(sw.switchTo('beta', { expected: stale }), /active pointer changed/);
  assert.equal(realpathSync(pointer), blood);
  result = await sw.switchTo('blood');
  server = result.server;
  assert.equal(result.status, 'switched');
  assert.equal(hash(config), initial);
  await load(p, readFileSync(tokenFile, 'utf8'), 'bravo', second);
  assert.equal((await request(p, revoked.token)).status, 200);
  cli(['revoke', '--gateway-dir', gateway, '--harness-id', revoked.harness_id]);
  assert.equal((await request(p, revoked.token)).status, 401);
  await stop(server);
  server = undefined;
  assert.equal(count(), 2);
  writeFileSync(skill, body('edited after upgrade'));
  writeFileSync(config, JSON.stringify({ ...settings, reuse: true }));
  const changed = hash(config);
  assert.notEqual(changed, initial);
  result = await sw.switchTo('beta');
  server = result.server;
  assert.equal(result.status, 'switched');
  assert.equal(hash(config), changed);
  assert.equal(readFileSync(tokenFile, 'utf8'), enrolled.token);
  await load(p, readFileSync(tokenFile, 'utf8'), 'alpha', body('edited after upgrade'));
  assert.equal((await request(p, revoked.token)).status, 401);
  await stop(server);
  server = undefined;
  assert.equal(count(), 3);
  assert.equal(count(), 3);
  verify('blood', blood);
  verify('beta', beta);
  assert.equal(hash(betaCli), hashes.beta);
  assert.equal(hash(bloodCli), hashes.blood);
  assert(!sw.attempts.some((attempt) => attempt.timedOut));
  console.log(
    JSON.stringify({
      status: 'pass',
      runtime: process.platform,
      counts: [1, 2, 3],
      attempts: sw.attempts,
      distinct_reads: true,
      configuration_edit_retained: true,
      credential_retained: true,
      edit_after_rollback: true,
      revoked: true,
      integrity: 'ok',
      refused_candidate: true,
      failed_start_restored: true,
      stale_pointer_refused: true,
      revoked_in_blood: true,
      retry: true,
      lock_contention_refused: true,
      busy: { phase: busy.phase, exitCode: busy.exitCode, signal: busy.signal, recovery: busy.recovery },
      sha256: hashes,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      status: 'failed',
      attempts: switcher?.attempts,
      phase: error.phase ?? 'assertion_or_setup',
      exitCode: error.exitCode ?? null,
      signal: error.signal ?? null,
      code: error.code ?? null,
    }),
  );
  process.exitCode = 1;
} finally {
  if (server) await switcher.stop(server).catch(() => {});
  if (occupied?.listening) await new Promise((r) => occupied.close(r));
  checkFixture();
  rmSync(root, { recursive: true, force: true });
}
