import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexCatalog } from '../src/inventory/onboard-codex.js';

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comb-codex-onboard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return await realpath(dir);
}

async function fake(dir: string, response: string) {
  const executable = path.join(dir, 'fake-codex');
  await writeFile(executable, `#!/usr/bin/env node\nlet buf='';process.stdin.on('data',d=>{buf+=d;let i;while((i=buf.indexOf('\\n'))>=0){let m=JSON.parse(buf.slice(0,i));buf=buf.slice(i+1);if(m.id===1)console.log(JSON.stringify({id:1,result:{}}));if(m.id===2){${response}}}});\n`, { mode: 0o700 });
  return executable;
}

test('native listing keeps disabled entries distinct without claiming use', async t => {
  const dir = await fixture(t);
  const executable = await fake(dir, `console.log(JSON.stringify({id:2,result:{data:[{cwd:process.cwd(),skills:[{name:'active',enabled:true},{name:'disabled',enabled:false}],errors:[]}]}}))`);
  const result = await codexCatalog(dir, executable);
  assert.equal(result.agent, `codex:project:${dir}`);
  assert.deepEqual(result.skills, [{ name: 'active', status: 'listed' }, { name: 'disabled', status: 'blocked' }]);
});

test('partial native catalog and mismatched project fail closed', async t => {
  const dir = await fixture(t);
  let executable = await fake(dir, `console.log(JSON.stringify({id:2,result:{data:[{cwd:process.cwd(),skills:[],errors:[{message:'unreadable'}]}]}}))`);
  await assert.rejects(codexCatalog(dir, executable), /codex_catalog_incomplete/);
  executable = await fake(dir, `console.log(JSON.stringify({id:2,result:{data:[{cwd:'/elsewhere',skills:[],errors:[]}]}}))`);
  await assert.rejects(codexCatalog(dir, executable), /codex_catalog_incomplete/);
});

test('installed Codex reports synthetic skill in isolated dev profile', { skip: !process.env.COMB_TEST_CODEX_BIN }, async t => {
  const dir = await fixture(t);
  const home = path.join(dir, 'profile');
  const project = path.join(dir, 'project');
  const skill = path.join(home, 'skills', 'synthetic');
  await mkdir(skill, { recursive: true });
  await mkdir(project);
  await writeFile(path.join(skill, 'SKILL.md'), '---\nname: synthetic\ndescription: A synthetic test skill.\n---\nTest.\n');
  const module = fileURLToPath(new URL('../src/inventory/onboard-codex.js', import.meta.url));
  const script = `import {codexCatalog} from ${JSON.stringify('file://' + module)}; console.log(JSON.stringify(await codexCatalog(${JSON.stringify(project)}, process.env.COMB_TEST_CODEX_BIN)));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, HOME: dir, CODEX_HOME: home, HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9' },
    encoding: 'utf8', timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const catalog = JSON.parse(result.stdout);
  assert.equal(catalog.agent, `codex:project:${project}`);
  assert.deepEqual(catalog.skills.filter((s: { name: string }) => s.name === 'synthetic'), [{ name: 'synthetic', status: 'listed' }]);
});
