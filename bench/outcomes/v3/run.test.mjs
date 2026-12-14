import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { after, test } from 'node:test';
import { chmod, link, lstat, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from './cases.mjs';

const execFile = promisify(execFileCallback);
const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.join(here, 'run.mjs');
const createdRoots = new Set();

after(async () => {
  for (const root of createdRoots) await rm(root, { recursive: true, force: true });
});

async function prepare() {
  const { stdout } = await execFile(process.execPath, [runner, 'prepare']);
  const result = JSON.parse(stdout);
  createdRoots.add(result.runRoot);
  return { root: result.runRoot, plan: JSON.parse(await readFile(result.plan, 'utf8')) };
}

function itemFor(plan, id = plan.cases[0].id) {
  return plan.cases.find((item) => item.id === id);
}

async function putResult(details, value) {
  await writeFile(details.result, `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
}

async function grade(root) {
  const { stdout } = await execFile(process.execPath, [runner, 'grade', root]);
  return JSON.parse(stdout);
}

async function assertCliFailure(args, expected) {
  await assert.rejects(execFile(process.execPath, args), (error) => String(error.stderr).includes(expected));
}

test('prepares opaque, private, rotated fixtures with identical task input', async () => {
  const { root, plan } = await prepare();
  assert.equal(plan.cases.length, 10);
  assert.deepEqual(plan.cases.map((item) => item.id), cases.map((item) => item.id));
  assert.equal((await lstat(path.join(root, 'operator', 'plan.json'))).mode & 0o077, 0);

  const workerDirectories = new Set();
  for (const [index, item] of plan.cases.entries()) {
    assert.deepEqual(item.order, ['none', 'manual', 'auto', 'preload'].map((_, offset, list) => list[(index + offset) % list.length]));
    const requestTexts = [];
    const inputs = [];
    for (const arm of item.order) {
      const details = item.arms[arm];
      const opaque = path.basename(details.directory);
      assert.match(opaque, /^[a-f0-9]{20}$/);
      assert(!workerDirectories.has(opaque));
      workerDirectories.add(opaque);
      assert.equal(path.dirname(details.directory), path.join(root, 'workers'));
      assert(!path.basename(details.directory).includes(arm));
      assert.equal(details.delivery, 'unverified');
      requestTexts.push(await readFile(path.join(details.directory, 'request.txt'), 'utf8'));
      inputs.push(await readFile(path.join(details.directory, 'input.json'), 'utf8'));
      assert.equal((await lstat(path.join(details.directory, 'request.txt'))).mode & 0o077, 0);
      const files = await readdir(details.directory);
      assert(!files.includes('plan.json'));
      assert(!files.includes('result.json'));
      if (arm === 'none') assert.deepEqual(files, ['input.json', 'request.txt']);
      if (arm === 'manual') assert.deepEqual(await readdir(path.join(details.directory, '.agents', 'skills')), [item.skill]);
      if (arm === 'auto') assert.deepEqual((await readdir(path.join(details.directory, '.agents', 'skills'))).sort(), cases.map((entry) => entry.skill).sort());
      if (arm === 'preload') {
        assert.equal(path.dirname(details.contextFile), path.join(root, 'operator', 'preload'));
        assert.equal((await lstat(details.contextFile)).mode & 0o077, 0);
        assert.equal(details.contextFile.endsWith('.md'), true);
      }
    }
    assert.equal(new Set(requestTexts).size, 1);
    assert.equal(requestTexts[0], cases[index].prompt);
    assert.equal(new Set(inputs).size, 1);
  }
  assert.equal(workerDirectories.size, 40);
});

test('grades actual JSON deeply and reports missing, failed, and delivery separately', async () => {
  const { root, plan } = await prepare();
  for (const item of plan.cases) {
    for (const arm of item.order) {
      if (item.id === plan.cases[0].id && arm === 'none') continue;
      const value = structuredClone(item.expected);
      if (item.id === plan.cases[1].id && arm === 'manual') {
        const key = Object.keys(value)[0];
        value[key] = `wrong value but same key: ${key}`;
      }
      await putResult(item.arms[arm], value);
    }
  }
  await assert.rejects(putResult(plan.cases[0].arms.manual, {}), /EEXIST/);
  const report = await grade(root);
  assert.deepEqual(report.summary, { passed: 38, missing: 1, failed: 1 });
  assert.equal(report.cases[0].arms.none.outcome.status, 'missing');
  assert.equal(report.cases[1].arms.manual.outcome.status, 'failed');
  assert.equal(report.cases[1].arms.manual.outcome.reason, 'result_mismatch');
  assert.equal(report.cases[0].arms.auto.outcome.status, 'passed');
  assert.equal(report.cases[0].arms.auto.delivery, 'unverified');
  assert.match(report.proof, /No successful skill use or harness execution is inferred/);
});

test('delivery evidence is a separate operator record and skill revision must match', async () => {
  const { root, plan } = await prepare();
  const item = plan.cases[0];
  const arm = 'manual';
  const details = item.arms[arm];
  const wrongRevision = `sha256:${'0'.repeat(64)}`;
  await assertCliFailure([runner, 'prove', root, details.runId, 'codex', 'session:12', 'skill', item.skill, wrongRevision], 'delivery_revision_mismatch');
  const revision = `sha256:${item.skillSha256}`;
  const { stdout } = await execFile(process.execPath, [runner, 'prove', root, details.runId, 'codex', 'session:12', 'skill', item.skill, revision]);
  assert.equal(JSON.parse(stdout).delivery, 'operator_recorded');
  await assertCliFailure([runner, 'prove', root, details.runId, 'codex', 'session:12', 'skill', item.skill, revision], 'delivery_already_recorded');
  const report = await grade(root);
  assert.equal(report.cases[0].arms.manual.delivery, 'operator_recorded');
  assert.equal(report.cases[0].arms.auto.delivery, 'unverified');
});

test('rejects plan tampering against signature and current trusted fixtures', async () => {
  const { root, plan } = await prepare();
  const planFile = path.join(root, 'operator', 'plan.json');
  const mutations = [
    (value) => { value.cases[0].expected = {}; },
    (value) => { value.cases[0].id = value.cases[1].id; },
    (value) => { value.cases[0].order.reverse(); },
    (value) => { value.cases[0].arms.manual.directory = value.cases[0].arms.auto.directory; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(plan);
    mutate(changed);
    await writeFile(planFile, `${JSON.stringify(changed)}\n`, { flag: 'w', mode: 0o600 });
    await assertCliFailure([runner, 'grade', root], 'invalid_operator_plan');
  }
});

test('rejects symlinked and hardlinked result artifacts', async () => {
  const symlinkRun = await prepare();
  const one = symlinkRun.plan.cases[0].arms.none;
  const target = path.join(one.directory, 'target.json');
  await writeFile(target, '{}', { flag: 'wx', mode: 0o600 });
  await import('node:fs/promises').then(({ symlink }) => symlink(target, one.result));
  await assertCliFailure([runner, 'grade', symlinkRun.root], 'artifact_reused_or_unsafe');

  const hardlinkRun = await prepare();
  const first = hardlinkRun.plan.cases[0].arms.none;
  const second = hardlinkRun.plan.cases[0].arms.manual;
  await putResult(first, hardlinkRun.plan.cases[0].expected);
  await link(first.result, second.result);
  await assertCliFailure([runner, 'grade', hardlinkRun.root], 'artifact_reused_or_unsafe');
});

test('keeps task-specific roots outside the checkout and does not follow directory links', async () => {
  const { root, plan } = await prepare();
  assert.equal(path.dirname(root), await import('node:fs/promises').then(({ realpath }) => realpath(os.tmpdir())));
  const workers = path.join(root, 'workers');
  const firstDirectory = plan.cases[0].arms.none.directory;
  await rm(workers, { recursive: true, force: true });
  await writeFile(workers, 'not a directory', { flag: 'wx', mode: 0o600 });
  await assertCliFailure([runner, 'grade', root], 'artifact_reused_or_unsafe');
  await chmod(firstDirectory, 0o700).catch(() => {});
});

test('rejects changed worker inputs and skill copies before accepting evidence', async () => {
  for (const location of [
    arms => path.join(arms.none.directory, 'input.json'),
    arms => arms.preload.contextFile,
    arms => path.join(arms.manual.directory, '.agents', 'skills', cases[0].skill, 'SKILL.md'),
  ]) {
    const { root, plan } = await prepare();
    await writeFile(location(plan.cases[0].arms), '{}');
    await assertCliFailure([runner, 'grade', root], 'source_changed_since_prepare');
  }
});

test('incident ties follow the requested order and all expense codes are disclosed', () => {
  const events = cases.find(item => item.id === 'incident-timeline').expected.events;
  const keys = events.map(({ at, source, event }) => [at, source, event].join('|'));
  assert.deepEqual(keys, [...keys].sort());
  const expense = cases.find(item => item.id === 'expense-review');
  for (const decision of expense.expected.decisions) assert.ok(expense.prompt.includes(decision.reason));
});

test('all output fields are visible in the shared request or supplied data', () => {
  for (const item of cases) {
    const visible = item.prompt + JSON.stringify(item.input);
    function check(value) {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (!Array.isArray(value)) assert.ok(visible.includes(key), item.id + ' missing ' + key);
        check(child);
      }
    }
    check(item.expected);
  }
});

test('rejects a run root accessible to other users', async () => {
  const { root } = await prepare();
  await chmod(root, 0o750);
  try { await assertCliFailure([runner, 'grade', root], 'unsafe_operator_plan'); }
  finally { await chmod(root, 0o700); }
});
