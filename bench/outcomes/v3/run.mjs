#!/usr/bin/env node
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from './cases.mjs';

const arms = ['none', 'manual', 'auto', 'preload'];
const idPattern = /^[a-z0-9][a-z0-9-]{0,47}$/;
const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.join(here, 'skills');

function safeId(value) {
  return typeof value === 'string' && idPattern.test(value);
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function sourceDigest(suite, skills) {
  return digest(JSON.stringify(canonical({
    cases: suite.map(({ id, category, skill, prompt, input, expected }) => ({ id, category, skill, prompt, input, expected })),
    skills: [...skills].sort(([a], [b]) => a.localeCompare(b)).map(([skill, body]) => [skill, digest(body)]),
  })));
}

function planSignature(plan, key) {
  const { integrity, ...body } = plan;
  return createHmac('sha256', key).update(JSON.stringify(canonical(body))).digest('hex');
}

function jsonCopy(value) {
  return JSON.parse(JSON.stringify(value));
}

function validateCases(input) {
  if (!Array.isArray(input) || input.length !== 10) throw new Error('suite_requires_ten_cases');
  const ids = new Set();
  const skills = new Set();
  for (const item of input) {
    if (!item || !safeId(item.id) || !safeId(item.category) || !safeId(item.skill) || typeof item.prompt !== 'string' || !item.prompt.trim()) throw new Error('invalid_case');
    if (ids.has(item.id)) throw new Error('duplicate_case');
    ids.add(item.id);
    skills.add(item.skill);
    for (const key of ['input', 'expected']) {
      if (item[key] === undefined || item[key] === null || typeof item[key] !== 'object') throw new Error('case_data_must_be_json_object');
      try { jsonCopy(item[key]); } catch { throw new Error('case_data_must_be_json_object'); }
    }
  }
  if (skills.size !== 10) throw new Error('each_case_needs_one_distinct_skill');
  return [...input];
}

async function copySkill(source, destination) {
  const info = await lstat(source);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('unsafe_skill_source');
  await mkdir(destination, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    const child = await lstat(from);
    if (child.isSymbolicLink()) throw new Error('unsafe_skill_source');
    if (child.isDirectory()) await copySkill(from, to);
    else if (child.isFile()) {
      await copyFile(from, to);
      await chmod(to, 0o600);
    }
    else throw new Error('unsafe_skill_source');
  }
}

function rotatedArms(index) {
  return arms.map((_, offset) => arms[(index + offset) % arms.length]);
}

async function prepare() {
  const suite = validateCases(cases);
  const sourceSkills = new Map();
  for (const skill of new Set(suite.map((item) => item.skill))) {
    const file = path.join(skillRoot, skill, 'SKILL.md');
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('skill_file_missing_or_unsafe');
    sourceSkills.set(skill, await readFile(file, 'utf8'));
  }
  const parent = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(parent, 'comb-v3-'));
  await chmod(root, 0o700);
  const operator = path.join(root, 'operator');
  const workers = path.join(root, 'workers');
  await mkdir(operator, { mode: 0o700 });
  await mkdir(path.join(operator, 'preload'), { mode: 0o700 });
  await mkdir(workers, { mode: 0o700 });
  const plan = {
    schema: 'thehivecomb.v3.plan.v1',
    createdAt: new Date().toISOString(),
    sourceSha256: sourceDigest(suite, sourceSkills),
    instructions: 'Private operator plan. Never copy this file into a worker directory or give it to a harness.',
    cases: [],
  };
  for (const [index, item] of suite.entries()) {
    const order = rotatedArms(index);
    const skillSha256 = digest(sourceSkills.get(item.skill));
    const taskPlan = { id: item.id, category: item.category, skill: item.skill, skillSha256, order, expected: jsonCopy(item.expected), arms: {} };
    const inputText = `${JSON.stringify(item.input, null, 2)}\n`;
    const requestText = item.prompt;
    for (const arm of order) {
      const armOpaque = randomBytes(10).toString('hex');
      const directory = path.join(workers, armOpaque);
      await mkdir(directory, { mode: 0o700 });
      const runId = randomBytes(16).toString('hex');
      await writeFile(path.join(directory, 'input.json'), inputText, { flag: 'wx', mode: 0o600 });
      await writeFile(path.join(directory, 'request.txt'), requestText, { flag: 'wx', mode: 0o600 });
      if (arm === 'manual') {
        const destination = path.join(directory, '.agents', 'skills', item.skill);
        await copySkill(path.join(skillRoot, item.skill), destination);
        if (digest(await readFile(path.join(destination, 'SKILL.md'), 'utf8')) !== skillSha256) throw new Error('source_changed_during_prepare');
      } else if (arm === 'auto') {
        const vault = path.join(directory, '.agents', 'skills');
        await mkdir(vault, { recursive: true, mode: 0o700 });
        for (const skill of sourceSkills.keys()) {
          const destination = path.join(vault, skill);
          await copySkill(path.join(skillRoot, skill), destination);
          if (digest(await readFile(path.join(destination, 'SKILL.md'), 'utf8')) !== digest(sourceSkills.get(skill))) throw new Error('source_changed_during_prepare');
        }
      } else if (arm === 'preload') {
        const preloadFile = path.join(operator, 'preload', `${armOpaque}.md`);
        await writeFile(preloadFile, sourceSkills.get(item.skill), { flag: 'wx', mode: 0o600 });
        taskPlan.preloadFile = preloadFile;
      }
      const setup = {
        none: { delivery: 'unverified', instruction: 'Run this request in a fresh session without enabling a skill source.' },
        manual: { delivery: 'unverified', skillPath: path.join(directory, '.agents', 'skills', item.skill, 'SKILL.md'), instruction: 'Use the harness native shortcut for the named skill, then send request.txt unchanged.' },
        auto: { delivery: 'unverified', skillRoot: path.join(directory, '.agents', 'skills'), instruction: 'Connect this fixture library through the harness native skill integration, then send request.txt unchanged and let the harness choose.' },
        preload: { delivery: 'unverified', contextFile: path.join(operator, 'preload', `${armOpaque}.md`), instruction: 'Add this skill through the harness native session context before sending request.txt unchanged.' },
      }[arm];
      taskPlan.arms[arm] = { runId, directory, result: path.join(directory, 'result.json'), state: 'prepared', ...setup };
    }
    plan.cases.push(taskPlan);
  }
  const key = randomBytes(32);
  plan.integrity = planSignature(plan, key);
  await writeFile(path.join(operator, 'plan.key'), key, { flag: 'wx', mode: 0o600 });
  await writeFile(path.join(operator, 'plan.json'), `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  return { status: 'prepared', runRoot: root, cases: plan.cases.length, armsPerCase: arms.length, order: 'rotated', plan: path.join(operator, 'plan.json'), note: 'No harness was run. Use the private operator plan to execute each arm through the harness native workflow.' };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

async function checkFixture(root, file, text) {
  await assertPrivateDirectory(root, path.dirname(file));
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size !== Buffer.byteLength(text) || !(await readFile(file)).equals(Buffer.from(text))) {
    throw new Error('source_changed_since_prepare');
  }
}

async function readPlan(root) {
  if (((await lstat(root)).mode & 0o077) !== 0) throw new Error('unsafe_operator_plan');
  const operator = path.join(root, 'operator');
  const operatorInfo = await lstat(operator);
  if (!operatorInfo.isDirectory() || operatorInfo.isSymbolicLink() || (operatorInfo.mode & 0o077) !== 0) throw new Error('unsafe_operator_plan');
  const planFile = path.join(operator, 'plan.json');
  const planInfo = await lstat(planFile);
  if (!planInfo.isFile() || planInfo.isSymbolicLink() || (planInfo.mode & 0o077) !== 0) throw new Error('unsafe_operator_plan');
  const plan = JSON.parse(await readFile(planFile, 'utf8'));
  if (plan.schema !== 'thehivecomb.v3.plan.v1' || !Array.isArray(plan.cases) || plan.cases.length !== 10) throw new Error('invalid_operator_plan');
  const keyFile = path.join(operator, 'plan.key');
  const keyInfo = await lstat(keyFile);
  if (!keyInfo.isFile() || keyInfo.isSymbolicLink() || (keyInfo.mode & 0o077) !== 0) throw new Error('unsafe_operator_plan');
  const key = await readFile(keyFile);
  if (key.length !== 32 || typeof plan.integrity !== 'string') throw new Error('invalid_operator_plan');
  const given = Buffer.from(plan.integrity, 'hex');
  const expected = Buffer.from(planSignature(plan, key), 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('invalid_operator_plan');
  const suite = validateCases(cases);
  const sources = new Map();
  for (const skill of new Set(suite.map((item) => item.skill))) {
    const file = path.join(skillRoot, skill, 'SKILL.md');
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('skill_file_missing_or_unsafe');
    sources.set(skill, await readFile(file, 'utf8'));
  }
  if (plan.sourceSha256 !== sourceDigest(suite, sources)) throw new Error('source_changed_since_prepare');
  if (plan.cases.map((item) => item.id).join('\0') !== suite.map((item) => item.id).join('\0')) throw new Error('invalid_operator_plan');
  const dirs = new Set();
  const runs = new Set();
  const preloadFiles = new Set();
  for (const [index, item] of plan.cases.entries()) {
    const source = suite[index];
    if (!source || item.id !== source.id || item.category !== source.category || item.skill !== source.skill || item.skillSha256 !== digest(sources.get(item.skill))
      || JSON.stringify(canonical(item.expected)) !== JSON.stringify(canonical(source.expected))
      || JSON.stringify(item.order) !== JSON.stringify(rotatedArms(index))
      || Object.keys(item.arms).sort().join('\0') !== [...arms].sort().join('\0')) throw new Error('invalid_operator_plan');
    for (const arm of arms) {
      const details = item.arms[arm];
      const directory = details.directory;
      if (typeof directory !== 'string' || directory !== path.join(root, 'workers', path.basename(directory)) || !/^[a-f0-9]{20}$/.test(path.basename(directory))
        || dirs.has(path.basename(directory)) || !/^[a-f0-9]{32}$/.test(details.runId) || runs.has(details.runId)
        || details.result !== path.join(directory, 'result.json')) throw new Error('invalid_operator_plan');
      dirs.add(path.basename(directory));
      runs.add(details.runId);
      const expectedDirectory = path.join(root, 'workers', path.basename(directory));
      const common = { delivery: 'unverified' };
      if (arm === 'none') {
        if (details.skillPath !== undefined || details.skillRoot !== undefined || details.contextFile !== undefined || details.preloadFile !== undefined || details.instruction !== 'Run this request in a fresh session without enabling a skill source.') throw new Error('invalid_operator_plan');
      } else if (arm === 'manual') {
        if (details.skillPath !== path.join(expectedDirectory, '.agents', 'skills', item.skill, 'SKILL.md') || details.skillRoot !== undefined || details.contextFile !== undefined || details.instruction !== 'Use the harness native shortcut for the named skill, then send request.txt unchanged.') throw new Error('invalid_operator_plan');
      } else if (arm === 'auto') {
        if (details.skillRoot !== path.join(expectedDirectory, '.agents', 'skills') || details.skillPath !== undefined || details.contextFile !== undefined || details.instruction !== 'Connect this fixture library through the harness native skill integration, then send request.txt unchanged and let the harness choose.') throw new Error('invalid_operator_plan');
      } else {
        const preload = path.join(root, 'operator', 'preload', `${path.basename(directory)}.md`);
        if (details.contextFile !== preload || details.skillPath !== undefined || details.skillRoot !== undefined || details.instruction !== 'Add this skill through the harness native session context before sending request.txt unchanged.' || preloadFiles.has(preload)) throw new Error('invalid_operator_plan');
        preloadFiles.add(preload);
      }
      await checkFixture(root, path.join(directory, 'input.json'), JSON.stringify(source.input, null, 2) + '\n');
      await checkFixture(root, path.join(directory, 'request.txt'), source.prompt);
      if (arm === 'preload') await checkFixture(root, details.contextFile, sources.get(item.skill));
      if (arm === 'auto' || arm === 'manual') {
        const vault = path.join(directory, '.agents', 'skills');
        await assertPrivateDirectory(root, vault);
        const names = arm === 'auto' ? [...sources.keys()].sort() : [item.skill];
        if (JSON.stringify((await readdir(vault)).sort()) !== JSON.stringify(names)) throw new Error('source_changed_since_prepare');
        for (const name of names) await checkFixture(root, path.join(vault, name, 'SKILL.md'), sources.get(name));
      }
      if (details.delivery !== common.delivery) throw new Error('invalid_operator_plan');
    }
  }
  if (preloadFiles.size !== 10) throw new Error('invalid_operator_plan');
  return plan;
}

const evidenceRefPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/;
const harnessPattern = /^[a-z][a-z0-9._-]{0,39}$/;

async function proveDelivery(runRoot, runId, harness, evidenceRef, skill, revision) {
  const root = await realpath(runRoot);
  if (path.dirname(root) !== await realpath(os.tmpdir()) || !path.basename(root).startsWith('comb-v3-')) throw new Error('run_root_must_be_fresh_external_root');
  const plan = await readPlan(root);
  if (!harnessPattern.test(harness) || !evidenceRefPattern.test(evidenceRef)) throw new Error('invalid_delivery_proof');
  const match = plan.cases.flatMap((item) => Object.entries(item.arms).map(([arm, details]) => ({ item, arm, details }))).find((row) => row.details.runId === runId);
  if (!match) throw new Error('unknown_arm_run');
  let proof;
  if (match.arm === 'none') {
    if (skill !== undefined || revision !== undefined) throw new Error('invalid_delivery_proof');
    proof = { schema: 'thehivecomb.v3.delivery.v1', status: 'operator_recorded', method: 'none-confirmed', harness, runId, evidenceRef };
  } else {
    if (skill !== match.item.skill || revision !== `sha256:${match.item.skillSha256}`) throw new Error('delivery_revision_mismatch');
    proof = { schema: 'thehivecomb.v3.delivery.v1', status: 'operator_recorded', method: match.arm, harness, runId, skill, revision, evidenceRef };
  }
  const deliveryDir = path.join(root, 'operator', 'delivery');
  try { await mkdir(deliveryDir, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const deliveryInfo = await lstat(deliveryDir);
  if (!deliveryInfo.isDirectory() || deliveryInfo.isSymbolicLink() || (deliveryInfo.mode & 0o077) !== 0) throw new Error('unsafe_delivery_proof');
  const deliveryFile = path.join(deliveryDir, `${runId}.json`);
  try { await writeFile(deliveryFile, `${JSON.stringify(proof, null, 2)}\n`, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('delivery_already_recorded'); throw error; }
  return { status: 'delivery_recorded', delivery: proof.status, runId, evidenceRef };
}

async function deliveryFor(root, item, arm, details) {
  const file = path.join(root, 'operator', 'delivery', `${details.runId}.json`);
  let info;
  try { await assertPrivateDirectory(root, path.dirname(file)); info = await lstat(file); } catch (error) { if (error.code === 'ENOENT') return 'unverified'; throw new Error('unsafe_delivery_proof'); }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || (info.mode & 0o077) !== 0) throw new Error('unsafe_delivery_proof');
  let proof;
  try { proof = JSON.parse(await readFile(file, 'utf8')); } catch { throw new Error('unsafe_delivery_proof'); }
  if (proof.schema !== 'thehivecomb.v3.delivery.v1' || proof.status !== 'operator_recorded' || proof.runId !== details.runId || !harnessPattern.test(proof.harness) || !evidenceRefPattern.test(proof.evidenceRef)) return 'invalid';
  if (arm === 'none') return proof.method === 'none-confirmed' && proof.skill === undefined && proof.revision === undefined ? 'operator_recorded' : 'invalid';
  return proof.method === arm && proof.skill === item.skill && proof.revision === `sha256:${item.skillSha256}` ? 'operator_recorded' : 'invalid';
}

async function assertPrivateDirectory(root, directory) {
  const relative = path.relative(root, directory);
  let current = root;
  for (const part of relative.split(path.sep)) {
    if (!part || part === '.') continue;
    current = path.join(current, part);
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('artifact_reused_or_unsafe');
  }
}

async function grade(runRoot) {
  const root = await realpath(runRoot);
  if (path.dirname(root) !== await realpath(os.tmpdir()) || !path.basename(root).startsWith('comb-v3-')) throw new Error('run_root_must_be_fresh_external_root');
  const plan = await readPlan(root);
  const seenFiles = new Set();
  const results = [];
  for (const item of plan.cases) {
    const actualByArm = {};
    for (const arm of item.order) {
      const location = item.arms[arm].result;
      const expectedLocation = path.join(item.arms[arm].directory, 'result.json');
      if (location !== expectedLocation) throw new Error('invalid_operator_plan');
      await assertPrivateDirectory(root, path.dirname(location));
      const workerPath = await realpath(path.dirname(location));
      if (!workerPath.startsWith(`${root}${path.sep}`)) throw new Error('artifact_outside_run_root');
      let info;
      try { info = await lstat(location); } catch (error) {
        if (error.code === 'ENOENT') { actualByArm[arm] = { status: 'missing' }; continue; }
        throw new Error('artifact_unavailable');
      }
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('artifact_reused_or_unsafe');
      const identity = `${info.dev}:${info.ino}`;
      if (seenFiles.has(identity)) throw new Error('artifact_reused_or_unsafe');
      seenFiles.add(identity);
      let actual;
      try { actual = JSON.parse(await readFile(location, 'utf8')); } catch { actualByArm[arm] = { status: 'failed', reason: 'invalid_json' }; continue; }
      const expected = item.expected;
      const passed = JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected));
      actualByArm[arm] = passed ? { status: 'passed' } : { status: 'failed', reason: 'result_mismatch' };
    }
      results.push({ case: item.id, category: item.category, order: item.order, arms: Object.fromEntries(await Promise.all(arms.map(async (arm) => [arm, { delivery: await deliveryFor(root, item, arm, item.arms[arm]), outcome: actualByArm[arm] }])) ) });
  }
  const summary = Object.fromEntries(['passed', 'missing', 'failed'].map((status) => [status, results.reduce((total, item) => total + Object.values(item.arms).filter((arm) => arm.outcome.status === status).length, 0)]));
  return { schema: 'thehivecomb.v3.results.v1', proof: 'Artifact checks only. Delivery status is shown separately and is operator-recorded only when evidence was registered. No successful skill use or harness execution is inferred.', summary, cases: results };
}

async function main(argv) {
  const [command, root, ...extra] = argv;
  if (command === 'prepare' && !root && extra.length === 0) return prepare();
  if (command === 'grade' && root && extra.length === 0) return grade(root);
  if (command === 'prove' && root && extra.length >= 4) {
    const [runId, harness, evidenceRef, mode, skill, revision, ...rest] = extra;
    if (rest.length || (mode !== 'none' && mode !== 'skill')) throw new Error('usage: node run.mjs prove <fresh-run-root> <arm-run-id> <harness> <evidence-ref> none | skill <skill-name> <sha256:revision>');
    if (mode === 'none' && extra.length !== 4) throw new Error('invalid_delivery_proof');
    if (mode === 'skill' && extra.length !== 6) throw new Error('invalid_delivery_proof');
    return proveDelivery(root, runId, harness, evidenceRef, mode === 'skill' ? skill : undefined, mode === 'skill' ? revision : undefined);
  }
  throw new Error('usage: node run.mjs prepare | node run.mjs grade <fresh-run-root> | node run.mjs prove <fresh-run-root> <arm-run-id> <harness> <evidence-ref> none | skill <skill-name> <sha256:revision>');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((result) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)).catch((error) => {
    const safeErrors = new Set(['suite_requires_ten_cases', 'invalid_case', 'duplicate_case', 'each_case_needs_one_distinct_skill', 'case_data_must_be_json_object', 'skill_file_missing_or_unsafe', 'unsafe_skill_source', 'source_changed_during_prepare', 'unsafe_operator_plan', 'invalid_operator_plan', 'source_changed_since_prepare', 'run_root_must_be_fresh_external_root', 'artifact_outside_run_root', 'artifact_reused_or_unsafe', 'artifact_unavailable', 'invalid_delivery_proof', 'delivery_revision_mismatch', 'delivery_already_recorded', 'unsafe_delivery_proof', 'unknown_arm_run', 'usage: node run.mjs prepare | node run.mjs grade <fresh-run-root> | node run.mjs prove <fresh-run-root> <arm-run-id> <harness> <evidence-ref> none | skill <skill-name> <sha256:revision>']);
    process.stderr.write(`${safeErrors.has(error.message) ? error.message : 'v3_run_failed'}\n`);
    process.exitCode = 2;
  });
}
