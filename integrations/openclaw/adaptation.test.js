import test from "node:test";
import assert from "node:assert/strict";
import { adaptationRequest, adaptedGuidance } from "./index.js";

test("delivery plan requires an explicit profile and the original format", () => {
  const env = { COMB_MODEL_ADAPT: "1", COMB_MODEL_PROFILE: "gemma" };
  const msg = "Return only a JSON object";
  assert.deepEqual(adaptationRequest(msg, {}), {});
  assert.deepEqual(adaptationRequest(msg, { ...env, COMB_MODEL_PROFILE: "unknown" }), {});
  const req = adaptationRequest(msg, env);
  assert.equal(req.json_only, true);
  const plan = { profile: "gemma", structured: true, guidance: "Already loaded." };
  assert.equal(adaptedGuidance(req, plan, 0), plan.guidance);
  for (const n of [undefined, 1]) assert.equal(adaptedGuidance(req, plan, n), "");
  for (const p of [undefined, { ...plan, profile: "haiku" }, { ...plan, structured: false }])
    assert.equal(adaptedGuidance(req, p, 0), "");
  assert.equal(adaptedGuidance(adaptationRequest("Do not return JSON", env), plan, 0), "");
});

test('Haiku separates the task from the sole requested output without affecting prose', async()=>{
 const {structuredReply}=await import('./index.js');
 const task='Preloaded procedure.';
 for (const p of [{},{delivery_profile:'luna',json_only:true},{delivery_profile:'gemma',json_only:true},{delivery_profile:'haiku',json_only:false}])
   assert.equal(structuredReply(task,p),task);
 const formatted=structuredReply(task,{delivery_profile:'haiku',json_only:true});
 assert.ok(formatted.startsWith(task));
 assert.match(formatted,/one response/);
 assert.match(formatted,/silently/);
});

test('JSON follow-up supplies prior assistant context except for the Gemma profile', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { default: plugin } = await import('./index.js');
  const dir = await mkdtemp(join(tmpdir(), 'comb-followup-'));
  const token = join(dir, 'token');
  await writeFile(token, 'test-token');
  const old = { ...process.env };
  const realFetch = globalThis.fetch;
  try {
    const calls = [];
    globalThis.fetch = async (_url, options) => {
      const call = JSON.parse(options.body);
      if (call.method === 'theangryskills/hint') calls.push(call.params);
      return { status: 200, json: async () => ({ result: { status: 'ok', action: 'quiet' } }) };
    };
    for (const profile of ['luna', 'haiku', 'gemma', 'off']) {
      process.env.COMB_MODEL_ADAPT = profile === 'off' ? '0' : '1';
      process.env.COMB_MODEL_PROFILE = profile;
      let hook;
      plugin.register({ pluginConfig: { gatewayUrl: 'http://localhost/mcp', tokenFile: token, hintSource: 'gateway' }, registerTool() {}, on(name, fn) { if (name === 'before_prompt_build') hook = fn; } });
      const prompt = 'Use the same procedure for this case. Return only a JSON object.';
      const previous = 'For cold storage deliveries, follow the thawing procedure.';
      await hook({ prompt, currentUserMessage: prompt, messages: [{ role: 'assistant', content: previous }] }, { agentId: 'main', sessionId: profile, runId: profile });
      assert.equal(calls.at(-1).previous, profile === 'gemma' ? undefined : previous, profile);
    }
  } finally {
    globalThis.fetch = realFetch;
    for (const key of ['COMB_MODEL_ADAPT', 'COMB_MODEL_PROFILE']) {
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    }
    await rm(dir, { recursive: true, force: true });
  }
});
