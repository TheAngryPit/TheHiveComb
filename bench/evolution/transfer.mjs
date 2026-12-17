import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adapters } from '../../dist/src/bench/arms.js';
import { parseTranscript } from '../../dist/src/bench/transcript.js';
import { authGuard, codexTurn } from './pressure.mjs';
import { propose } from './lifecycle.mjs';
import { RevisionLab } from './revisions.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const name = 'harbour-label';
const owner = 'fixture';
const description = 'Encode a harbour dispatch label for a numbered parcel.';
const prefix = '---\nname: ' + name + '\ndescription: ' + description + '\n---\n';
const body = (east, west) => prefix + 'For east use ' + east + '. For west use ' + west + '. Output the code, a hyphen, then the parcel number. Preserve leading zeros.\n';

async function turn(authFile, version, lane, parcel, arm) {
  const base = await fs.mkdtemp(join(tmpdir(), 'comb-transfer-'));
  let runtime;
  try {
    const dir = join(base, 'fixture');
    await fs.mkdir(dir);
    await fs.writeFile(join(dir, 'SKILL.md'), version.body);
    const options = { cliPath: join(root, 'dist/src/cli.js'), env: { PATH: process.env.PATH }, extraEnvNames: [], codexAuthFile: authFile };
    runtime = await adapters.find(a => a.id === 'native').setup({ host: 'codex', bins: { codex: 'codex' }, suite: { skills: [{ name, description, dir }] }, options, armDir: base });
    const prompt = 'Encode the harbour dispatch label for ' + lane + ' parcel ' + parcel + '. Return only the label.';
    const start = performance.now();
    const answer = await codexTurn(prompt, runtime);
    const elapsed = Math.round(performance.now() - start);
    const result = parseTranscript('codex', answer.stdout);
    if (answer.exitCode !== 0 || !result.ended || result.failed) throw new Error('incomplete');
    return { arm, lane, parcel, revision: version.hash, ms: elapsed, tokens: result.tokens, output: result.answer?.trim() };
  } finally {
    try { await runtime?.stop(); }
    finally { await fs.rm(base, { recursive: true, force: true }); }
  }
}

export async function experiment(runTurn) {
  const code = () => randomBytes(6).toString('hex');
  const old = code(), current = code(), west = code();
  const ledger = new RevisionLab([{ name, owner, body: body(old, west) }]);
  const before = ledger.read(name);
  const scope = { harness: 'codex', agent: 'fixture', revision: before.hash, authorized: true, owned: true, validated: true };
  const events = [], results = [];
  for (const parcel of ['10', '11']) {
    const { output, ...row } = await runTurn(before, 'east', parcel, 'before');
    const corrected = output === old + '-' + parcel;
    results.push({ ...row, correct: output === current + '-' + parcel, corrected });
    if (corrected) events.push({ ...scope, runId: parcel, skill: name, feedback: 'correction', correctionId: 'rule-v2', outcome: 'failed' });
  }
  const decision = propose(events, [{ ...scope, name }])[0];
  const manual = body(current, west);
  if (decision?.action === 'revise' && decision.skill === name) {
    const candidate = before.body.replace(old, current);
    const checks = [current, west].map(token => ({ before: before.body.includes(token), after: candidate.includes(token) }));
    const draft = ledger.propose({ owner, name, body: candidate, expectedHash: before.hash, heldout: checks });
    ledger.approve(draft.id, { owner, expectedHash: before.hash });
  }
  const assisted = ledger.read(name);
  const edited = new RevisionLab([{ owner, name, body: manual }]).read(name);
  const arms = [['unchanged', before], ['manual', edited], ['assisted', assisted]];
  for (const [i, parcel] of ['10', '007', '42'].entries()) {
    const lane = i === 2 ? 'west' : 'east';
    for (let j = 0; j < arms.length; j++) {
      const [arm, version] = arms[(i + j) % arms.length];
      const { output, ...row } = await runTurn(version, lane, parcel, arm);
      results.push({ ...row, correct: output === (lane === 'west' ? west : current) + '-' + parcel });
    }
  }
  if (assisted.hash !== before.hash) ledger.rollback(name, { owner, expectedHash: assisted.hash });
  return { results, action: decision?.action ?? 'none', restored: ledger.read(name).hash === before.hash };
}

export async function creation(runTurn) {
  const east = randomBytes(6).toString('hex');
  const west = randomBytes(6).toString('hex');
  const events = ['12', '13', '14'].map(runId => ({
    harness: 'codex', agent: 'fixture', runId, workflowName: name, outcome: 'succeeded',
    validated: true, authorized: true, absenceVerified: true, knownEquivalent: false,
  }));
  const decision = propose(events, [])[0];
  if (decision?.action !== 'create' || decision.skill !== name) throw new Error('no_creation_evidence');
  const ledger = new RevisionLab();
  const candidate = body(east, west);
  const draft = ledger.propose({ owner, name, body: candidate,
    heldout: [east, west].map(token => ({ before: false, after: candidate.includes(token) })) });
  const approved = ledger.approve(draft.id, { owner, expectedHash: null });
  const version = ledger.read(name);
  const duplicates = propose(events, [{ name, harness: 'codex', agent: 'fixture' }]).length;
  const results = [];
  for (const [lane, parcel] of [['west', '15'], ['east', '016']]) {
    const { output, ...row } = await runTurn(version, lane, parcel, 'created');
    results.push({ ...row, correct: output === (lane === 'west' ? west : east) + '-' + parcel });
  }
  ledger.rollback(name, { owner, expectedHash: approved.hash });
  return { action: decision.action, duplicates, restored: ledger.read(name) === null, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || !['--run', '--create'].includes(process.argv[2])) console.log('Usage: transfer.mjs --run|--create <ChatGPT auth file>');
  else {
    try {
      const auth = resolve(process.argv[3]);
      await authGuard(auth);
      console.log(JSON.stringify(await (process.argv[2] === '--create' ? creation : experiment)(turn.bind(null, auth))));
    } catch {
      console.error('Incomplete experiment. Do not score.');
      process.exitCode = 1;
    }
  }
}

export function correctionTransfer() {
  const training = [
    { request: 'label east parcel', correction: 'east rule', skill: 'label', revision: 'r1', scope: 'codex' },
    { request: 'label east package', correction: 'east rule', skill: 'label', revision: 'r1', scope: 'codex' },
    { request: 'label west parcel', correction: 'west rule', skill: 'label', revision: 'r1', scope: 'codex' },
    { request: 'label west package', correction: 'west rule', skill: 'label', revision: 'r1', scope: 'codex' },
  ];
  const tasks = [
    { request: 'please label this east shipment', expected: 'east rule' },
    { request: 'west label for a shipment', expected: 'west rule' },
    { request: 'label east west parcel', expected: null },
    { request: 'paint house blue', expected: null },
    { request: 'label east parcel', revision: 'r2', expected: null },
    { request: 'label east parcel', scope: 'other', expected: null },
    { request: 'label east parcel', skill: 'review', expected: null },
    { request: 'do not label east parcel', expected: null },
    { request: "don't label east parcel", expected: null },
    { request: 'mark eastern shipment', expected: 'east rule' },
  ];
  const words = text => new Set(text.toLowerCase().replace(/['’]/g, '').match(/[a-z]+/g) ?? []);
  function retrieve(request, records, scope, revision, skill) {
    const query = words(request);
    if (['not', 'never', 'dont'].some(word => query.has(word))) return null;
    const scores = new Map();
    for (const row of records) {
      if (row.scope !== scope || row.revision !== revision || row.skill !== skill) continue;
      const tokens = words(row.request);
      const score = [...tokens].filter(token => query.has(token)).length / tokens.size;
      scores.set(row.correction, Math.max(scores.get(row.correction) ?? 0, score));
    }
    const ranked = [...scores].sort((a, b) => b[1] - a[1]);
    return ranked[0]?.[1] >= 0.66 && (ranked[1]?.[1] ?? 0) < ranked[0][1] ? ranked[0][0] : null;
  }
  return tasks.map(({ expected, ...task }) => {
    const scope = task.scope ?? 'codex', revision = task.revision ?? 'r1', skill = task.skill ?? 'label';
    return { ...task, expected, baseline: retrieve(task.request, [], scope, revision, skill),
      assisted: retrieve(task.request, training, scope, revision, skill) };
  });
}
