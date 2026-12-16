import assert from 'node:assert/strict';
import { cp, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withGateway } from '../../dist/tests/fixtures/preload-env.js';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import plugin from '../../integrations/openclaw/index.js';
import { loadSuite, percentile } from './lib.mjs';

const { dir, tasks } = loadSuite('test');
const records = (await readFile(new URL('runs/v4.test.repeat-20261215.responses.jsonl', import.meta.url),'utf8')).trim().split('\n').map(line => JSON.parse(line));
const refresh = OwnerVault.prototype.refresh;
const original = globalThis.fetch;
const summary = {};
for (const mode of ['refresh','warm']) await withGateway({ answer: {}, preload: true, before: async ({vault}) => {
  await rename(vault, vault + '-fixture');
  await cp(join(dir,'skills'),vault,{ recursive:true });
}}, async env => {
  const tokenFile = join(env.gatewayDir,'test-token');
  await writeFile(tokenFile,env.tokens.openclaw,{mode:0o600});
  const hooks = {};
  const expected = new Map(await Promise.all(tasks.filter(t=>t.target).map(async task =>
    [task.id, await readFile(join(dir,'skills',task.target,'SKILL.md'),'utf8')])));
  plugin.register({
    pluginConfig: {gatewayUrl:'http://127.0.0.1:'+env.port+'/mcp',tokenFile,vaultRoot:env.vault,preload:true,hintSource:'gateway'},
    logger:{info(){},warn(){}},runtime:{}, registerTool() {}, on(name,fn){ hooks[name]=fn; },
  });
  let calls = 0, current;
  globalThis.fetch = async (url,options) => {
    if (String(url).startsWith(env.model.url+'/')) {
      const payload = JSON.parse(options.body);
      assert.equal(payload.state.request,current.prompt);
      assert.equal(Object.keys(payload.state.skills).length,80);
      const {a,b,fit,model} = records.find(r=>r.id===current.id);
      const choice = probabilities => ({type:'choice',choice:Object.keys(probabilities).sort((x,y)=>probabilities[y]-probabilities[x])[0],probabilities});
      calls++;
      return Response.json({model,answers:{pick_a:choice(a),pick_b:choice(b),any_fits:{type:'noul',noul:fit}}});
    }
    assert.equal(String(url),'http://127.0.0.1:'+env.port+'/mcp');
    return original(url,options);
  };
  try {
    const times = [];
    OwnerVault.prototype.refresh = function(force){ return refresh.call(this,force || mode==='refresh'); };
    for (const task of tasks.filter(t=>t.target)) {
      current = task;
      const id = mode + task.id;
      const start = performance.now();
      const result = await hooks.before_prompt_build({prompt:task.prompt,currentUserMessage:task.prompt,messages:[{role:'user',content:task.prompt}]},{agentId:'benchmark',sessionId:id,runId:id});
      times.push(performance.now()-start);
      assert.ok(result?.prependContext?.includes(expected.get(task.id)),task.id+' '+result?.prependContext?.slice(0,100));
    }
    summary[mode]={n:times.length,p50:percentile(times,.5),p95:percentile(times,.95)};
    assert.equal(calls,60);
  } finally {
    globalThis.fetch=original;
    OwnerVault.prototype.refresh=refresh;
  }
});
console.log(JSON.stringify(summary));
