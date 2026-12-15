#!/usr/bin/env node
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';

const shortlistSize = 5;
const defaults = { typingCharsPerSecond: 4.5 };

function prefixAt(text, fraction) {
  return text.slice(0, Math.max(1, Math.ceil(text.length * fraction))).trimEnd();
}

function truncateLastWord(text, chars = 2) {
  const end = text.length;
  const start = text.lastIndexOf(' ') + 1;
  return end - start > chars ? `${text.slice(0, end - chars)}` : text;
}

function removeLastWord(text) {
  const end = text.trimEnd().lastIndexOf(' ');
  return end > 0 ? text.slice(0, end) : text;
}

export function composerEvents(prompt, index) {
  const quarter = prefixAt(prompt, 0.25);
  const half = prefixAt(prompt, 0.5);
  const threeQuarter = prefixAt(prompt, 0.75);
  const events = [{ kind: 'typing', text: quarter, fraction: 0.25 }];

  if (index % 3 === 0) {
    events.push({ kind: 'asr-interim', text: truncateLastWord(half), fraction: 0.5 });
    events.push({ kind: 'asr-correction', text: half, fraction: 0.5 });
  } else if (index % 3 === 1) {
    events.push({ kind: 'typing', text: half, fraction: 0.5 });
    events.push({ kind: 'composer-edit', text: removeLastWord(threeQuarter), fraction: 0.75 });
    events.push({ kind: 'composer-correction', text: threeQuarter, fraction: 0.75 });
  } else {
    events.push({ kind: 'typing', text: half, fraction: 0.5 });
    events.push({ kind: 'typing', text: threeQuarter, fraction: 0.75 });
  }

  if (index % 7 === 3) events.push({ kind: 'cancel', text: '', fraction: events.at(-1).fraction });
  else events.push({ kind: 'submit', text: prompt, fraction: 1 });
  return events;
}

function search(vault, text) {
  const started = performance.now();
  const result = vault.search(text, shortlistSize);
  return { ...result, elapsedMs: performance.now() - started };
}

export async function runPreroll({ typingCharsPerSecond = defaults.typingCharsPerSecond } = {}) {
  if (!Number.isFinite(typingCharsPerSecond) || typingCharsPerSecond <= 0) throw new RangeError('typingCharsPerSecond must be positive');

  const suite = await loadSuite(shippedSuiteDir('v2'));
  const tasks = suite.tasks.filter(task => task.split === 'test');
  const vault = new OwnerVault(`${suite.dir}/skills`);
  await vault.refresh(true);
  const totals = {
    tasks: tasks.length,
    submitted: 0,
    submittedTargetTasks: 0,
    submittedNoTargetTasks: 0,
    cancelled: 0,
    partialQueries: 0,
    asrInterimEvents: 0,
    asrCorrectionEvents: 0,
    composerEditEvents: 0,
    composerCorrectionEvents: 0,
    partialShortlistCandidateCount: 0,
    wastedCandidatesAbsentFromFinalShortlist: 0,
    finalShortlistTargetTop1: 0,
    finalShortlistTargetTop5: 0,
    finalShortlistOnNoTarget: 0,
    partialTop1AgreedWithFinal: 0,
    partialTop1ComparedWithFinal: 0,
    simulatedTypingCharsPerSecond: typingCharsPerSecond,
    simulatedLocalCompositionWindowMs: 0,
    simulatedLocalSearchOverlapMs: 0,
    stableCandidateUpdates: 0,
    changedCandidateUpdates: 0,
    measuredLocalSearchTotalMs: 0,
  };

  for (const [index, task] of tasks.entries()) {
    const partialNames = new Set();
    let lastPartialTop1 = null;
    let previousPartialShortlist = null;
    let lastFraction = 0;
    let finalShortlist = null;
    let cancelled = false;
    for (const event of composerEvents(task.prompt, index)) {
      if (event.kind === 'cancel') {
        cancelled = true;
        totals.cancelled++;
        break;
      }
      if (event.kind === 'submit') {
        const final = search(vault, event.text);
        totals.measuredLocalSearchTotalMs += final.elapsedMs;
        finalShortlist = final.candidates.map(item => item.name);
        if (task.target !== null) {
          totals.submittedTargetTasks++;
          if (finalShortlist[0] === task.target) totals.finalShortlistTargetTop1++;
          if (finalShortlist.includes(task.target)) totals.finalShortlistTargetTop5++;
        } else {
          totals.submittedNoTargetTasks++;
          if (finalShortlist.length > 0) totals.finalShortlistOnNoTarget++;
        }
        totals.submitted++;
        continue;
      }

      const partial = search(vault, event.text);
      totals.measuredLocalSearchTotalMs += partial.elapsedMs;
      totals.partialQueries++;
      if (event.kind === 'asr-interim') totals.asrInterimEvents++;
      if (event.kind === 'asr-correction') totals.asrCorrectionEvents++;
      if (event.kind === 'composer-edit') totals.composerEditEvents++;
      if (event.kind === 'composer-correction') totals.composerCorrectionEvents++;
      for (const candidate of partial.candidates) {
        totals.partialShortlistCandidateCount++;
        partialNames.add(candidate.name);
      }
      const currentShortlist = partial.candidates.map(item => item.name);
      if (previousPartialShortlist !== null) {
        if (JSON.stringify(currentShortlist) === JSON.stringify(previousPartialShortlist)) totals.stableCandidateUpdates++;
        else totals.changedCandidateUpdates++;
      }
      previousPartialShortlist = currentShortlist;
      const elapsedCompositionMs = Math.max(0, task.prompt.length * (event.fraction - lastFraction)) / typingCharsPerSecond * 1000;
      totals.simulatedLocalCompositionWindowMs += elapsedCompositionMs;
      totals.simulatedLocalSearchOverlapMs += Math.min(partial.elapsedMs, elapsedCompositionMs);
      lastFraction = Math.max(lastFraction, event.fraction);
      lastPartialTop1 = partial.candidates[0]?.name ?? null;
    }

    // Every prepared shortlist is advisory only. The simulator never loads a skill or emits partial text.
    if (!cancelled && finalShortlist) {
      totals.wastedCandidatesAbsentFromFinalShortlist += [...partialNames].filter(name => !finalShortlist.includes(name)).length;
      totals.partialTop1ComparedWithFinal++;
      if (lastPartialTop1 !== null && lastPartialTop1 === finalShortlist[0]) totals.partialTop1AgreedWithFinal++;
    } else if (partialNames.size > 0) {
      totals.wastedCandidatesAbsentFromFinalShortlist += partialNames.size;
    }
  }

  return {
    schema: 'thehivecomb.preroll.simulation.v1',
    source: 'v2 held-out requests; local OwnerVault.search; deterministic composer/ASR event simulation',
    safety: { partialTextTransmitted: false, skillsActivated: 0 },
    assumptions: {
      typingCharsPerSecond: totals.simulatedTypingCharsPerSecond,
      simulatedLocalWork: 'Only synchronous local OwnerVault.search time is measured. Composition windows use the stated simulated typing rate. Overlap is an estimate, not a measured UI result. No hosted calls are included.',
    },
    totals,
    rates: {
      finalTop1Agreement: totals.partialTop1ComparedWithFinal ? totals.partialTop1AgreedWithFinal / totals.partialTop1ComparedWithFinal : null,
      finalTop5TargetRecall: totals.submittedTargetTasks ? totals.finalShortlistTargetTop5 / totals.submittedTargetTasks : null,
      finalNoTargetCandidateRate: totals.submittedNoTargetTasks ? totals.finalShortlistOnNoTarget / totals.submittedNoTargetTasks : null,
      localWorkOverlapShare: totals.measuredLocalSearchTotalMs ? totals.simulatedLocalSearchOverlapMs / totals.measuredLocalSearchTotalMs : 0,
      stableCandidateUpdateShare: totals.stableCandidateUpdates + totals.changedCandidateUpdates ? totals.stableCandidateUpdates / (totals.stableCandidateUpdates + totals.changedCandidateUpdates) : null,
    },
  };
}

async function main(argv) {
  const rate = argv.indexOf('--typing-chars-per-second');
  if (argv.some(arg => arg !== '--typing-chars-per-second' && !/^\d+(\.\d+)?$/.test(arg))) throw new Error('unknown argument');
  const typingCharsPerSecond = rate >= 0 ? Number(argv[rate + 1]) : defaults.typingCharsPerSecond;
  process.stdout.write(`${JSON.stringify(await runPreroll({ typingCharsPerSecond }), null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  });
}
