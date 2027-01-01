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
