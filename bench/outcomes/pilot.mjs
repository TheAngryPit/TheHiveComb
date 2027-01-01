#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, realpath, stat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const schema = 'thehivecomb.outcomes.v1';
const idPattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function requireId(value, label) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new Error(`invalid_${label}`);
  return value;
}

export function validateManifest(input) {
  if (!input || input.schema !== schema || !Array.isArray(input.tasks) || !Array.isArray(input.runs)) throw new Error('invalid_manifest');
  const taskIds = new Set();
  for (const task of input.tasks) {
    const id = requireId(task?.id, 'task_id');
    requireId(task?.category, 'category');
    if (taskIds.has(id)) throw new Error('duplicate_task_id');
    taskIds.add(id);
    if (!task.check || !['json-required', 'sha256'].includes(task.check.type)) throw new Error('invalid_check');
    if (task.check.type === 'json-required' && (!Array.isArray(task.check.keys) || task.check.keys.length === 0 || task.check.keys.some((key) => typeof key !== 'string' || !key))) throw new Error('invalid_json_check');
    if (task.check.type === 'sha256' && !/^[a-f0-9]{64}$/.test(task.check.expected)) throw new Error('invalid_sha256_check');
    if (task.candidateSkill !== undefined) requireId(task.candidateSkill, 'candidate_skill');
  }
  const pairKeys = new Set();
  const runIds = new Set();
  const artifacts = new Set();
  for (const run of input.runs) {
    if (!taskIds.has(run?.taskId) || !['native', 'comb'].includes(run?.arm)) throw new Error('invalid_run');
    const key = `${run.taskId}/${run.arm}`;
    if (pairKeys.has(key)) throw new Error('duplicate_run');
    pairKeys.add(key);
    if (typeof run.artifact !== 'string' || !run.artifact || path.isAbsolute(run.artifact)) throw new Error('invalid_artifact_path');
    requireId(run.runId, 'run_id');
    if (runIds.has(run.runId)) throw new Error('duplicate_run_id');
    runIds.add(run.runId);
    const artifact = path.normalize(run.artifact);
    if (artifacts.has(artifact)) throw new Error('duplicate_artifact');
    artifacts.add(artifact);
  }
  for (const task of input.tasks) {
    if (!pairKeys.has(`${task.id}/native`) || !pairKeys.has(`${task.id}/comb`)) throw new Error('incomplete_pair');
  }
  return input;
}

async function safeArtifact(root, relative) {
  const target = await realpath(path.resolve(root, relative));
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith(`..${path.sep}`) || rel === '..' || path.isAbsolute(rel)) throw new Error('artifact_outside_root');
  return target;
}

async function checkArtifact(root, run, check, identities) {
  let file;
  try { file = await safeArtifact(root, run.artifact); } catch (error) {
    return { outcome: 'unknown', reason: error?.code === 'ENOENT' ? 'artifact_missing' : error?.message === 'artifact_outside_root' ? 'artifact_outside_root' : 'artifact_unavailable' };
  }
  const metadata = await stat(file, { bigint: true }).catch(() => null);
  if (!metadata?.isFile()) return { outcome: 'unknown', reason: 'artifact_unreadable' };
  const identity = `${metadata.dev}:${metadata.ino}`;
  if (identities.has(identity)) throw new Error('duplicate_artifact');
  identities.add(identity);
  let bytes;
  try { bytes = await readFile(file); } catch { return { outcome: 'unknown', reason: 'artifact_unreadable' }; }
  if (check.type === 'sha256') {
    return createHash('sha256').update(bytes).digest('hex') === check.expected
      ? { outcome: 'pass', checks: 1 }
      : { outcome: 'fail', checks: 1, reason: 'hash_mismatch' };
  }
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { return { outcome: 'fail', checks: 1, reason: 'invalid_json' }; }
  const missing = check.keys.filter((key) => {
    let node = value;
    for (const part of key.split('.')) {
      if (!node || typeof node !== 'object' || !Object.hasOwn(node, part)) return true;
      node = node[part];
    }
    return false;
  });
  return missing.length
    ? { outcome: 'fail', checks: check.keys.length, reason: 'required_fields_missing', missingFields: missing.length }
    : { outcome: 'pass', checks: check.keys.length };
}

function summarizeReplay(replay, expectedHarness, expectedRun) {
  if (!replay || replay.status !== 'ok' || !Array.isArray(replay.activations)) return { state: 'unavailable', activations: 0, delivered: 0, skills: 0, finished: false };
  const receipts = replay.activations;
  const finish = replay.finished;
  const same = (left, right) => left?.host === right?.host && left?.harness === right?.harness && left?.agent === right?.agent
    && left?.session_id === right?.session_id && left?.run_id === right?.run_id;
  const correlated = Boolean(finish && finish.harness === expectedHarness && finish.run_id === expectedRun
    && typeof finish.host === 'string' && typeof finish.agent === 'string' && typeof finish.session_id === 'string'
    && typeof finish.at === 'number' && receipts.every((row) => same(row, finish) && typeof row.at === 'number' && row.at <= finish.at));
  if (!correlated) return { state: 'ambiguous', evidenceComplete: false, activations: receipts.length, delivered: 0, skills: 0, finished: Boolean(finish), revisions: [] };
  const delivered = receipts.filter((row) => row.delivered === 1 && row.revision_status === 'complete');
  const skills = new Set(delivered.map((row) => row.skill_id));
  const finished = Boolean(finish);
  const complete = receipts.length > 0 && delivered.length === receipts.length;
  const revisions = receipts.map((row) => ({ skill: row.skill_id, revision: row.skill_revision, revisionStatus: row.revision_status, delivered: row.delivered === 1, source: row.activation_source }));
  return { state: 'available', evidenceComplete: complete, activations: receipts.length, delivered: delivered.length, skills: skills.size, finished, revisions };
}

function replayRun(cli, gatewayDir, harnessId, runId) {
  const command = /\.m?js$/.test(cli) ? process.execPath : cli;
  const args = /\.m?js$/.test(cli) ? [cli] : [];
  const result = spawnSync(command, [...args, 'v2', 'gateway', 'replay', '--gateway-dir', gatewayDir, '--harness-id', harnessId, '--run-id', runId, '--json'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

export async function analyze(input, { manifestDir, gatewayDir, cli, harnessId }) {
  const manifest = validateManifest(input);
  if (gatewayDir && cli && harnessId) requireId(harnessId, 'harness_id');
  const root = await realpath(path.resolve(manifestDir, input.artifactRoot ?? 'artifacts'));
  const resolvedArtifacts = new Set();
  const pairs = new Map(manifest.runs.map(run => [run.taskId + '/' + run.arm, run]));
  const output = [];
  const all = new Map();
  for (const task of manifest.tasks) {
    const arms = {};
    for (const arm of ['native', 'comb']) {
      const run = pairs.get(task.id + '/' + arm);
      const result = await checkArtifact(root, run, task.check, resolvedArtifacts);
      const rawReceipt = gatewayDir && cli && harnessId ? replayRun(cli, gatewayDir, harnessId, run.runId) : null;
      const receipt = summarizeReplay(rawReceipt, harnessId, run.runId);
      arms[arm] = { outcome: result.outcome, reason: result.reason ?? null, missingFields: result.missingFields ?? 0, receipt, composition: !receipt.evidenceComplete ? 'unknown' : receipt.skills > 1 ? 'multi-skill' : receipt.skills === 1 ? 'single-skill' : 'none' };
    }
    for (const arm of ['native', 'comb']) Object.defineProperty(arms[arm], 'runId', { value: pairs.get(task.id + '/' + arm).runId });
    const comparison = arms.native.outcome === 'unknown' || arms.comb.outcome === 'unknown' ? 'inconclusive'
      : arms.native.outcome === arms.comb.outcome ? 'same' : arms.comb.outcome === 'pass' ? 'comb_pass_native_fail' : 'native_pass_comb_fail';
    const row = { task: task.id, checkId: createHash('sha256').update(JSON.stringify(task.check)).digest('hex'), category: task.category, native: arms.native, comb: arms.comb, comparison };
    Object.defineProperty(row, 'harness', { value: harnessId });
    output.push(row);
    if (task.candidateSkill && comparison === 'native_pass_comb_fail' && arms.comb.receipt.evidenceComplete && !arms.comb.receipt.revisions.some((row) => row.skill === task.candidateSkill)) {
      const key = task.candidateSkill;
      const group = all.get(key) ?? new Map();
      group.set(task.id, task.category);
      all.set(key, group);
    }
  }
  const gapDrafts = [...all].filter(([, cases]) => cases.size >= 3 && new Set(cases.values()).size >= 2).map(([skill, cases]) => ({ skill, failedTasks: cases.size, distinctCategories: new Set(cases.values()).size, taskIds: [...cases.keys()] }));
  const summary = {
    tasks: output.length,
    nativePass: output.filter((row) => row.native.outcome === 'pass').length,
    combPass: output.filter((row) => row.comb.outcome === 'pass').length,
    comparisons: Object.fromEntries(['same', 'inconclusive', 'comb_pass_native_fail', 'native_pass_comb_fail'].map((key) => [key, output.filter((row) => row.comparison === key).length])),
  };
  return { schema, statement: 'Deterministic artifact results and replay receipts are observations. Pair differences do not establish that Comb caused them.', summary, tasks: output, skillGapDrafts: gapDrafts };
}

export function assessWithBlood(report, binary, evidence = []) {
  const unknown = { status: 'inconclusive', reason: 'insufficient_verified_evidence' };
  const allowed = new Map([
    ['review_model_adaptation', 'reference_models_passed'],
    ['review_skill', 'references_failed_with_skill_and_passed_without'],
    ['no_issue_observed', 'all_passed'],
    [unknown.status, unknown.reason],
  ]);
  return report.tasks.map(task => {
    const unavailable = { task: task.task, ...unknown };
    const receipt = task.comb.receipt;
    if (!receipt.evidenceComplete || receipt.revisions?.length !== 1) return unavailable;
    const { skill, revision } = receipt.revisions[0];
    const baseline = task.native.receipt;
    if (!baseline?.finished || baseline.state !== 'available' || baseline.activations !== 0 ||
        baseline.revisions?.length !== 0 || !task.harness) return unavailable;
    const matches = evidence.filter(row => row?.case_id === task.task);
    if (!skill || !revision || matches.length !== 1) return unavailable;
    const input = matches[0];
    if (input.harness !== task.harness || input.skill !== skill || input.revision !== revision || !Array.isArray(input.trials)) return unavailable;
    const subjects = input.trials.filter(row => row?.reference === false);
    if (subjects.length !== 1 || subjects[0].with_outcome !== task.comb.outcome ||
        subjects[0].without_outcome !== task.native.outcome ||
        subjects[0].with_run !== task.comb.runId || subjects[0].without_run !== task.native.runId ||
        input.check_id !== task.checkId || !task.checkId) return unavailable;
    const result = spawnSync(binary, ['v2', 'outcomes', 'assess'], {
      input: JSON.stringify(input), encoding: 'utf8', timeout: 5000,
    });
    if (result.error || result.status !== 0) throw new Error('blood_assessment_unavailable');
    let assessment;
    try { assessment = JSON.parse(result.stdout); } catch { throw new Error('blood_assessment_unavailable'); }
    if (!allowed.has(assessment?.status) || allowed.get(assessment.status) !== assessment.reason)
      throw new Error('blood_assessment_invalid');
    return { task: task.task, status: assessment.status, reason: assessment.reason };
  });
}

export async function writeWorkshopDraft(report, outDir) {
  if (!report.skillGapDrafts.length) return null;
  await mkdir(outDir, { recursive: true });
  const lines = ['# Skill Workshop handoff draft', '', 'Human review required. This file does not create, install, publish or share a skill.', '', ...report.skillGapDrafts.flatMap((gap) => [
    `## Candidate: ${gap.skill}`, '', `Repeated deterministic misses: ${gap.failedTasks} distinct tasks across ${gap.distinctCategories} categories.`,
    `Evidence references: ${gap.taskIds.join(', ')}. Raw prompts and artifact contents are omitted.`,
    '', 'Suggested request for a relevant skill-authoring conversation:',
    `"Review the local cases ${gap.taskIds.join(', ')} for candidate ${gap.skill}. Decide whether they reveal a reusable procedure worth teaching. Do not treat activation as success. Show the proposed skill scope and examples for human review before creating or installing anything."`,
    '', 'Check for an existing skill first. If it failed to load, fix discovery. Only after review, replace the brackets and choose one native prompt. OpenClaw may apply edits immediately.',
    '', 'OpenClaw', '', `/learn Save or update ${gap.skill} for [trigger] using [verified procedure]. Check with [example].`,
    '', 'Codex', '', `$skill-creator Create or update ${gap.skill} for [trigger] using [verified procedure]. Check with [example].`, '',
  ])];
  const file = path.join(outDir, 'workshop-handoff-draft.md');
  await writeFile(file, `${lines.join('\n')}\n`, { flag: 'wx', mode: 0o600 });
  return file;
}

async function main(args) {
  const options = Object.fromEntries(args.slice(2).reduce((pairs, arg, index, list) => arg.startsWith('--') ? [...pairs, [arg.slice(2), list[index + 1]]] : pairs, []));
  if (!options.manifest) throw new Error('usage: node pilot.mjs --manifest <file> [--gateway-dir <dir> --cli <bin> --harness-id <id>] [--workshop-dir <dir>]');
  const manifestFile = path.resolve(options.manifest);
  let input;
  try { input = JSON.parse(await readFile(manifestFile, 'utf8')); } catch { throw new Error('manifest_unavailable_or_invalid'); }
  const report = await analyze(input, { manifestDir: path.dirname(manifestFile), gatewayDir: options['gateway-dir'], cli: options.cli, harnessId: options['harness-id'] });
  const evidence = options['paired-evidence'] ? JSON.parse(await readFile(options['paired-evidence'], 'utf8')) : [];
  if (!Array.isArray(evidence) || (options['paired-evidence'] && !options['blood-assessor'])) throw new Error('invalid_manifest');
  const assessments = options['blood-assessor'] ? assessWithBlood(report, options['blood-assessor'], evidence) : null;
  if (assessments) {
    report.discoveryGaps = report.skillGapDrafts;
    report.skillGapDrafts = [];
  }
  const draft = options['workshop-dir'] ? await writeWorkshopDraft(report, path.resolve(options['workshop-dir'])) : null;
  process.stdout.write(`${JSON.stringify({ ...report, ...(assessments ? { modelAssessments: assessments } : {}), workshopDraftWritten: Boolean(draft) }, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv).catch((error) => {
    const known = ['usage: node pilot.mjs --manifest <file> [--gateway-dir <dir> --cli <bin> --harness-id <id>] [--workshop-dir <dir>]', 'invalid_manifest', 'invalid_task_id', 'invalid_category', 'duplicate_task_id', 'invalid_check', 'invalid_json_check', 'invalid_sha256_check', 'invalid_candidate_skill', 'invalid_run', 'duplicate_run', 'invalid_artifact_path', 'invalid_run_id', 'duplicate_run_id', 'duplicate_artifact', 'incomplete_pair', 'invalid_harness_id', 'manifest_unavailable_or_invalid', 'blood_assessment_unavailable', 'blood_assessment_invalid'];
    process.stderr.write(`${known.includes(error.message) ? error.message : error.code === 'EEXIST' ? 'workshop_draft_already_exists' : 'pilot_failed'}\n`);
    process.exitCode = 2;
  });
}
