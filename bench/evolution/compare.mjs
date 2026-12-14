#!/usr/bin/env node
import { contextWarning } from './context.mjs';
import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const armNames = ['native', 'native-index', 'comb', 'comb-hook', 'comb-jev', 'comb-ranked', 'comb-preload', 'executor', 'skillrouter'];
const privateDetail = (value) => value
  .replace(/(?:\/Users\/[^/\s]+|\/Volumes\/[^/\s]+|\/private\/tmp|\/tmp|\/home\/[^/\s]+)(?:\/[^\s,;]*)?/g, '[local path]')
  .replace(/[A-Za-z]:\\(?:[^\\\s]+\\)*[^\\\s,;]*/g, '[local path]');

async function json(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function jsonl(file) {
  const text = await readFile(file, 'utf8');
  return text.split('\n').filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error(`invalid JSON on line ${index + 1} of ${path.basename(file)}`); }
  });
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function validManifest(run) {
  return run && run.schema === 'thehivecomb.bench.run.v1' && typeof run.suite === 'string'
    && ['claude', 'codex'].includes(run.host) && typeof run.host_version === 'string'
    && Array.isArray(run.arms) && Array.isArray(run.tasks) && Number.isInteger(run.trials) && run.trials > 0;
}

function validRecord(row) {
  return row && ['claude', 'codex'].includes(row.host) && typeof row.host_version === 'string'
    && typeof row.model === 'string' && armNames.includes(row.arm) && typeof row.task === 'string'
    && ['dev', 'test'].includes(row.split) && Number.isInteger(row.trial)
    && Array.isArray(row.loaded) && row.loaded.every((name) => typeof name === 'string')
    && Number.isFinite(row.duration_ms) && Number.isFinite(row.tool_calls)
    && (row.tokens === null || Number.isFinite(row.tokens))
    && (row.error_class === null || ['infrastructure', 'outcome'].includes(row.error_class));
}

async function readRun(directory) {
  const manifest = await json(path.join(directory, 'run.json'));
  if (!validManifest(manifest)) throw new Error(`${directory} has an invalid benchmark manifest`);
  const tasks = await jsonl(path.join(directory, 'tasks.jsonl'));
  const targetByTask = new Map(tasks.map((task) => [task.id, task]));
  const rawRecords = await jsonl(path.join(directory, 'records.jsonl'));
  if (!rawRecords.every(validRecord)) throw new Error(`${directory} contains an invalid trial record`);
  if (rawRecords.some((row) => !targetByTask.has(row.task))) throw new Error(`${directory} contains a record for a task absent from tasks.jsonl`);
  if (targetByTask.size !== tasks.length || new Set(manifest.tasks).size !== manifest.tasks.length ||
      manifest.tasks.some(id => !targetByTask.has(id))) throw new Error('inconsistent task manifest');
  for (const row of rawRecords) {
    if (row.host !== manifest.host || row.host_version !== manifest.host_version || row.suite !== manifest.suite ||
        !manifest.tasks.includes(row.task) || row.split !== targetByTask.get(row.task).split ||
        row.trial < 1 || row.trial > manifest.trials ||
        !manifest.arms.some(a => a.id === row.arm && a.status === 'run')) throw new Error('trial contradicts manifest');
  }
  const unique = new Map();
  for (const record of rawRecords) unique.set(`${record.arm}\0${record.task}\0${record.trial}`, record);
  const root = await realpath(directory);
  for (const row of unique.values()) {
    if (row.host !== 'codex' || !/^[a-zA-Z0-9_-]+$/.test(row.task)) continue;
    const file = path.join(root, 'transcripts', row.arm, row.task + '.' + row.trial + '.jsonl');
    try {
      if (await realpath(file) === file) row.contextWarning = contextWarning(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return { directory: root, manifest, targetByTask, records: [...unique.values()] };
}

function cohortId(run, model) {
  return JSON.stringify([run.manifest.host, run.manifest.host_version, run.manifest.suite, model]);
}

function armStats(rows, expectedTrials) {
  const measured = rows.filter((row) => row.error_class !== 'infrastructure');
  const targeted = measured.filter((row) => row.target !== null);
  const untargeted = measured.filter((row) => row.target === null);
  const delivered = (row) => row.loaded.includes(row.target) || (row.preload?.skill === row.target);
  const anyDelivery = (row) => row.loaded.length > 0 || Boolean(row.preload?.skill);
  const tokens = measured.flatMap((row) => row.tokens === null ? [] : [row.tokens]);
  return {
    recorded_test_trials: rows.length,
    skill_budget_warnings: rows.filter(r => r.contextWarning === true).length,
    skill_budget_unknown: rows.filter(r => r.contextWarning == null).length,
    expected_test_trials: expectedTrials,
    missing_test_trials: expectedTrials === null ? null : Math.max(0, expectedTrials - rows.length),
    infrastructure_errors: rows.filter((row) => row.error_class === 'infrastructure').length,
    outcome_endings: measured.filter((row) => row.error_class === 'outcome').length,
    target_delivered: { count: targeted.filter(delivered).length, denominator: targeted.length },
    wrong_delivery: { count: targeted.filter((row) => row.loaded.some((name) => name !== row.target) || (row.preload && row.preload.skill !== row.target)).length, denominator: targeted.length },
    clean_no_skill: { count: untargeted.filter((row) => !anyDelivery(row)).length, denominator: untargeted.length },
    unnecessary_delivery: { count: untargeted.filter(anyDelivery).length, denominator: untargeted.length },
    median_latency_ms: median(measured.map((row) => row.duration_ms)),
    median_tool_calls: median(measured.map((row) => row.tool_calls)),
    median_tokens: median(tokens),
    trials_with_token_usage: tokens.length,
  };
}

export async function compareRuns(directories) {
  if (!directories.length) throw new Error('usage: node compare.mjs <run-directory> [run-directory ...]');
  const runs = await Promise.all(directories.map(readRun));
  if (new Set(runs.map((run) => run.directory)).size !== runs.length) throw new Error('a run directory was supplied more than once');
  const groups = new Map();
  for (const [runIndex, run] of runs.entries()) {
    run.sourceRun = runIndex + 1;
    const models = new Set(run.records.filter((row) => row.split === 'test').map((row) => row.model));
    if (!models.size) models.add(run.manifest.model || 'unknown');
    const testTaskIds = run.manifest.tasks.filter((id) => run.targetByTask.get(id)?.split === 'test').sort();
    const taskSetHash = createHash('sha256').update(JSON.stringify(testTaskIds.map(id => {
      const { prompt, target } = run.targetByTask.get(id);
      return [id, prompt, target];
    }))).digest('hex');
    for (const model of models) {
      const id = `${cohortId(run, model)}|${taskSetHash}`;
      let group = groups.get(id);
      if (!group) {
        group = { host: run.manifest.host, host_version: run.manifest.host_version, suite: run.manifest.suite, model, taskSetHash, runs: [], arms: new Map(), run_model_conflicts: [] };
        groups.set(id, group);
      }
      group.runs.push(run.sourceRun);
      const visibleIds = run.manifest.tasks.filter((id) => run.targetByTask.get(id)?.split === 'test');
      const testRows = run.records.filter((row) => row.split === 'test' && row.model === model);
      const observedModels = new Set(run.records.filter((row) => row.split === 'test').map((row) => row.model));
      const runHasSingleModel = observedModels.size <= 1;
      if (!runHasSingleModel && !group.run_model_conflicts.includes(run.sourceRun)) group.run_model_conflicts.push(run.sourceRun);
      const statuses = new Map(run.manifest.arms.map((arm) => [arm.id, arm]));
      for (const armId of new Set([...armNames, ...testRows.map((row) => row.arm)])) {
        const status = statuses.get(armId);
        let arm = group.arms.get(armId);
        if (!arm) {
          arm = { id: armId, not_run: 0, requested: 0, not_run_reasons: [], rows: [], expected_test_trials: 0, expected_known: true, sources: [] };
          group.arms.set(armId, arm);
        }
        const armRows = testRows.filter((row) => row.arm === armId).map((row) => ({
          ...row,
          target: run.targetByTask.get(row.task)?.target ?? null,
        }));
        arm.rows.push(...armRows);
        if (runHasSingleModel) {
          if (status?.status === 'run') arm.requested += 1;
          if (status?.status === 'run') arm.expected_test_trials += visibleIds.length * run.manifest.trials;
        } else {
          arm.expected_known = false;
        }
        arm.sources.push(run.sourceRun);
        if (status?.status === 'not_run' && runHasSingleModel) {
          arm.not_run += 1;
          if (status.reason) {
            const reason = privateDetail(status.reason);
            if (!arm.not_run_reasons.includes(reason)) arm.not_run_reasons.push(reason);
          }
        }
      }
    }
  }
  return {
    schema: 'thehivecomb.bench.evolution.comparison.v1',
    input_runs: runs.map((run) => ({ source_run: run.sourceRun, host: run.manifest.host, suite: run.manifest.suite })),
    cohort_rule: 'Host, host version, suite, recorded model and exact test task set must all match. Metrics are never pooled across cohorts.',
    cohorts: [...groups.values()].map((group) => ({
      host: group.host,
      host_version: group.host_version,
      suite: group.suite,
      model: group.model,
      test_task_set_sha256: group.taskSetHash,
      source_runs: [...new Set(group.runs)],
      arms: [...group.arms.values()].map((arm) => ({
        id: arm.id,
        ...armStats(arm.rows, arm.expected_known ? arm.expected_test_trials : null),
        status: arm.rows.length ? 'run' : arm.not_run > 0 ? 'not_run' : arm.requested > 0 ? 'missing' : 'not_requested',
        not_run_records: arm.not_run,
        not_run_reasons: arm.not_run_reasons,
        sources: [...new Set(arm.sources)],
        ...(arm.id === 'executor' ? { comparison_limit: 'Executor uses its MCP skill tool, has different tool-search visibility, and blocks its call/execute/resume tools. Read its setup and eligibility reason before comparing.' } : {}),
      })).sort((a, b) => armNames.indexOf(a.id) - armNames.indexOf(b.id)),
      model_conflict_runs: group.run_model_conflicts,
    })).sort((a, b) => `${a.host}|${a.host_version}|${a.suite}|${a.model}`.localeCompare(`${b.host}|${b.host_version}|${b.suite}|${b.model}`)),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  compareRuns(process.argv.slice(2)).then((result) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  });
}
