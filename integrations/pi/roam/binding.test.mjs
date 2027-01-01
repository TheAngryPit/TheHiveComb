import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, unlinkSync, chmodSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scopedConnection } from './binding.mjs';
import { createHook } from './hook.mjs';

test('same conversation number on two workers cannot cross vault boundaries', async t => {
  const dir = mkdtempSync(join(tmpdir(),'roam-identity-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const folder = join(dir,'thehivecomb-vaults');
  mkdirSync(folder,{mode:0o700});
  const save = (session, token) => writeFileSync(join(folder,session+'.json'),
    JSON.stringify({session,token,url:'http://127.0.0.1:7777/mcp'}),{mode:0o600});
  save('one','A');
  save('two','B');
  const scope = session => () => ({session, main:'1'});
  const last = {role:'user',timestamp:1,content:[{type:'text',text:'sender'},{type:'text',text:'route ticket'}]};
  const api = {taskId:1,conversationId:1,entries:async () => ({items:[
    {kind:'pi.harness.input',conversationId:1,data:{author:{kind:'person'}},model:[last]},
  ]})};
  const get = id => scopedConnection(scope(id),api,dir)?.token;
  assert.equal(get('one'),'A');
  assert.equal(get('two'),'B');
  assert.equal(get('../one'),undefined);
  assert.equal(scopedConnection(scope('one'),{conversationId:2},dir),undefined);
  const calls = [];
  const ask = id => createHook(scope(id),dir,async ({token}) => {
    calls.push(token);
    if (token==='A') unlinkSync(join(folder,'one.json'));
    return 'instruction '+token;
  })({messages:[last]},api);
  const [a,b] = await Promise.all([ask('one'),ask('two')]);
  assert.equal(a,undefined);
  assert.match(JSON.stringify(b),/instruction B/);
  assert.deepEqual(calls,['A','B']);
  assert.equal(get('one'),undefined);
  symlinkSync('two.json',join(folder,'one.json'));
  assert.equal(get('one'),undefined);
  writeFileSync(join(dir,'thehivecomb-connection.json'),'{}');
  assert.equal(get('two'),undefined);
  unlinkSync(join(dir,'thehivecomb-connection.json'));
  chmodSync(folder,0o755);
  assert.equal(get('two'),undefined);
});
