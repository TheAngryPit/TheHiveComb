import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture, tool, view } from './fixture.mjs';

using f = createFixture();
f.add('alpha','First synthetic skill.','ALPHA');
f.add('beta','Second synthetic skill.','BETA');
const app = await f.instance('blood');
const path = join(app.dir, 'scopes', `${f.credentials.openclaw.id}.json`);
mkdirSync(join(app.dir, 'scopes'), { mode: 0o700, recursive: true });
function set(agents, all=true, folders=[]) {
  writeFileSync(path, JSON.stringify({schema_version:'theangryskills.harness-scope.v2',all,folders,categories:[],agents}), {mode:0o600});
}
async function probe(agent, skill, host='openclaw') {
  const meta = agent ? { _meta: { [view]: {agent} } } : {};
  return (await app.request(tool('load',{name:skill},meta),{host})).json.result.structuredContent.status;
}
set([{id:'aegis',folders:['alpha']},{id:'scout',folders:['beta']}]);
await app.start();
try {
  assert.equal(await probe('aegis','alpha'),'ok');
  assert.equal(await probe('aegis','beta'),'not_found');
  assert.equal(await probe('scout','alpha'),'not_found');
  assert.equal(await probe('scout','beta'),'ok');
  assert.equal(await probe('unknown','alpha'),'not_found');
  assert.equal(await probe(null,'alpha'),'not_found');
  assert.equal(await probe('scout','alpha','codex'),'ok');
  set([{id:'aegis',folders:[]},{id:'scout',folders:['beta']}]);
  assert.equal(await probe('aegis','alpha'),'not_found');
  assert.equal(await probe('scout','beta'),'ok');
  set([{id:'aegis',folders:['alpha','beta']}],false,['beta']);
  assert.equal(await probe('aegis','alpha'),'not_found');
  assert.equal(await probe('aegis','beta'),'ok');
  set([{id:'aegis',folders:['beta']},{id:'aegis',folders:['beta']}]);
  assert.equal(await probe('aegis','beta'),'not_found');
  writeFileSync(path, JSON.stringify({schema_version:'theangryskills.harness-scope.v1',folders:['alpha'],categories:[],agents:[]}), {mode:0o600});
  assert.equal(await probe('aegis','alpha'),'not_found');
  console.log('Blood gateway agent scope, live reload and revoke passed');
} finally { await app.stop(); }
