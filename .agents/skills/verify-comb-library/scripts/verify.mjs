#!/usr/bin/env node
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '../../../..');
const cli = join(root, 'bin/thehivecomb');
const fixture = await mkdtemp(join(tmpdir(), 'verify-comb-library-'));
const results = [];
const evidence = [];
function check(name, ok, detail = '') {
  results.push({ name, pass: Boolean(ok), detail });
  if (!ok) throw new Error(`${name}: ${detail || 'assertion failed'}`);
}
function run(args) {
  const result = spawnSync(cli, args, { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: join(fixture, 'home') }, timeout: 15000 });
  evidence.push({args, status:result.status, stdout:result.stdout, stderr:result.stderr});
  return { ...result, text: `${result.stdout || ''}${result.stderr || ''}` };
}
try {
  const vault = join(fixture, 'vault');
  const native = join(fixture, 'native');
  const source = join(fixture, 'source', 'fixture-skill');
  await Promise.all([mkdir(vault, { recursive: true }), mkdir(native, { recursive: true }), mkdir(source, { recursive: true }), mkdir(join(fixture, 'home'), { recursive: true })]);
  const body = '---\nname: fixture-skill\ndescription: Fixture procedure for accessibility review.\n---\n\nUse this procedure for the synthetic verification fixture.\n';
  await writeFile(join(source, 'SKILL.md'), body, { flag: 'wx' });
  await mkdir(join(native, 'native-review'), { recursive: true });
  await writeFile(join(native, 'native-review', 'SKILL.md'), '---\nname: native-review\ndescription: Review interface accessibility.\n---\n', { flag: 'wx' });

  const preview = run(['import', source, '--vault-root', vault]);
  check('import preview succeeds', preview.status === 0, preview.text.slice(0, 500));
  const destination = join(vault, 'fixture-skill', 'SKILL.md');
  let exists = true;
  try { await stat(destination); } catch { exists = false; }
  check('preview leaves vault unchanged', !exists);

  const applied = run(['import', source, '--vault-root', vault, '--apply']);
  check('import apply succeeds', applied.status === 0, applied.text.slice(0, 500));
  check('import preserves skill body', (await readFile(destination, 'utf8')) === body);

  const repeat = run(['import', source, '--vault-root', vault, '--apply']);
  check('repeat import refuses overwrite', repeat.status !== 0, repeat.text.slice(0, 300));
  check('existing body survives refused overwrite', (await readFile(destination, 'utf8')) === body);

  const before = await readFile(destination, 'utf8');
  const advice = run(['advise', 'Review interface accessibility using the fixture procedure', '--vault-root', vault, '--native-root', native]);
  check('advice succeeds', advice.status === 0, advice.text.slice(0, 500));
  const adviceJson = JSON.parse(advice.stdout);
  check('advice returns candidate list', Array.isArray(adviceJson.candidates));
  const candidates = adviceJson.candidates;
  check('advice identifies vault source', candidates.some(x => x.name === 'fixture-skill' && x.sources.includes('vault')));
  check('advice identifies native source', candidates.some(x => x.name === 'native-review' && x.sources.includes('native')));
  check('advice does not activate', candidates.every(x => !('activated' in x) && !('body' in x)));

  const audit = run(['audit', '--native-root', native, '--vault-root', vault]);
  check('audit succeeds', audit.status === 0, audit.text.slice(0, 500));
  const auditJson = JSON.parse(audit.stdout);
  check('audit reports both origins', JSON.stringify(auditJson).includes('native-review') && JSON.stringify(auditJson).includes('fixture-skill'));

  check("advice and audit preserve installed file", before === await readFile(destination, "utf8"));
  console.log(JSON.stringify({ pass: true, fixture, evidence, assertions: results }, null, 2));
  await rm(fixture, { recursive: true, force: true });
} catch (error) {
  console.error(JSON.stringify({ pass: false, fixture, error: String(error), assertions: results }, null, 2));
  process.exitCode = 1;
}
