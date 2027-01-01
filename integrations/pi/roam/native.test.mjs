import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createHook } from './hook.mjs';

test('only the authorized main conversation gets request-local instructions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'comb-roam-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const connection = JSON.stringify({url:'http://127.0.0.1:7777/mcp',token:'test'});
  const grant = join(dir,'thehivecomb-preload.json');
  const file = join(dir,'thehivecomb-connection.json');
  writeFileSync(file,connection,{mode:0o600});
  writeFileSync(grant,JSON.stringify({sessions:['alpha'],connectionHash:createHash('sha256').update(connection).digest('hex')}),{mode:0o600});
  let calls = 0, revoked = false, during = false;
  const run = async ({query}) => {
    calls++;
    assert.equal(query,'prioriza os pedidos');
    if (during) chmodSync(grant,0o644);
    return revoked ? undefined : 'COBALT-71';
  };
  const make = session => createHook(() => ({session, main:'1'}),dir,run);
  const a = make('alpha'), b = make('beta');
  const req = {messages:[{role:'user',content:'private history'},{role:'user',timestamp:100,content:[{type:'text',text:'private sender'},{type:'text',text:'prioriza os pedidos'}]}]};
  const entry = {kind:'pi.harness.input',conversationId:1,data:{author:{kind:'person'}},model:[req.messages.at(-1)]};
  const api = {conversationId:1,taskId:2,entries:async () => ({items:[{kind:'pi.system',model:[{role:'system'}]},entry]})};
  for (const data of [{author:{kind:'agent'}},{author:{kind:'person'},chat:{messages:1}}])
    assert.equal(await a(req,{...api,entries:async () => ({items:[{...entry,data}]})}),undefined);
  assert.equal(await b(req,api),undefined);
  assert.equal(await a(req,{...api,conversationId:2}),undefined);
  for (const msg of [{role:'toolResult',content:'data'},{role:'user',content:'/command'}])
    assert.equal(await a({messages:[msg]},api),undefined);
  assert.equal(calls,0);
  const delivered = (await a(req,api)).messages.at(-1).content;
  assert.deepEqual(delivered.slice(0,2),req.messages.at(-1).content);
  assert.match(delivered[2].text,/grants no permissions/);
  assert.match(delivered[2].text,/COBALT-71/);
  assert.doesNotMatch(JSON.stringify(req),/COBALT/);
  revoked = true;
  assert.equal(await a(req,{...api,taskId:3}),undefined);
  revoked = false;
  during = true;
  assert.equal(await a(req,{...api,taskId:4}),undefined);
  chmodSync(grant,0o600);
  writeFileSync(file,connection.replace('test','other'));
  assert.equal(await a(req,{...api,taskId:5}),undefined);
  assert.equal(calls,3);
});
