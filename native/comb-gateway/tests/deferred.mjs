import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { writeFileSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createFixture, populate, rpc, view } from "./fixture.mjs";

const key = "test-provider-key";
const outstanding = new Set();
const provider = createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const { questions, model } = JSON.parse(text);
  const answers = {};
  for (const [k, q] of Object.entries(questions)) {
    if (q.type === "noul") {
      const positive = ["is_task", "fits_0", "any_fits"].includes(k);
      answers[k] = { type: "noul", noul: positive ? 0.96 : 0.01 };
    } else {
      const choice = "issue-triage";
      answers[k] = { type: "choice", choice, probabilities: Object.fromEntries(
        Object.keys(q.criteria).map(name => [name, name === choice ? 0.9 : 0.01])) };
    }
  }
  const record = {
    authorized: req.headers.authorization === "Bearer " + key,
    closed: false,
    release() {
      if (!outstanding.delete(record)) return;
      res.end(JSON.stringify({model, answers, usage:{input_tokens:66,output_tokens:5}}));
    }
  };
  outstanding.add(record);
  res.on("close", () => { record.closed = true; outstanding.delete(record); });
});
provider.listen(0, "127.0.0.1");
await once(provider, "listening");
const url = "http://127.0.0.1:" + provider.address().port;
const records = {};
const output = process.env.COMB_EVIDENCE;
const until = async (test, why, ms = 2200) => {
  const end = performance.now() + ms;
  while (!test()) {
    if (performance.now() > end) throw new Error(why);
    await delay(4);
  }
};
const waiting = n => until(() => outstanding.size === n, "expected " + n + " provider requests, received " + outstanding.size);
const release = () => { for(const rec of outstanding) { assert(rec.authorized); rec.release(); } };
const label = response => response.json?.result?.why ?? response.json?.result?.reason ?? response.json.reason ?? response.code;
async function scenario(kind) {
  using f = createFixture();
  const issue = populate(f);
  const app = await f.instance(kind);
  const keyPath = join(app.dir, "test.key");
  writeFileSync(keyPath, key, {mode:0o600});
  const config = {provider:"typesafe", key_file:keyPath, model:"jev-1.0.0", base_url:url};
  const save = (name, data) => writeFileSync(join(app.dir, name+".json"), JSON.stringify(data), {mode:0o600});
  save("preload",{...config, codex:true});
  save("hint",config);
  const report = {};
  const request = (n, preload = "only") => rpc("theangryskills/hint", {
    session_id:"deferred-"+n, context_id:"ctx", run:"run", message:"Review support logs for ticket "+n, preload, _meta:{[view]:{agent:"worker"}}
  });
  const call = (n, host="openclaw", preload="only") => app.request(request(n,preload),{host});
  const configEnv = { THEHIVECOMB_DECISION_RECEIPTS:"1" };
  await app.start(configEnv);
  try {
    const active = Array.from({length:4}, (_, i) => call(i));
    for(const pending of active)pending.catch(()=>{});
    await waiting(4);
    const start = performance.now();
    const [ping, rejected] = await Promise.all([app.request(rpc("ping")), call(4)]);
    assert.equal(ping.code, 200);
    assert.deepEqual(ping.json.result, {});
    assert.equal(label(rejected), "hint_busy");
    assert.equal(outstanding.size, 4);
    report.ping_ms = +(performance.now()-start).toFixed(2);
    const independent = call(5, "codex","auto");
    independent.catch(()=>{});
    await waiting(5);
    release();
    const replies = await Promise.all([...active, independent]);
    report.accepted = replies.map(label);
    for (const reply of replies) assert.equal(reply.json.result.skill, "issue-triage");
    report.rejected = label(rejected);
    const restrict = call(6);
    await waiting(1);
    await app.scope(["factura"]);
    release();
    const denied = await restrict;
    report.denied = label(denied);
    assert.equal(denied.code, 401);
    await app.scope(null);
    const revised = call(7);
    await waiting(1);
    const path = join(issue.dir, "SKILL.md");
    writeFileSync(path, issue.body + "Extra step.\n");
    release();
    const recheck = await revised;
    assert.equal(label(recheck), "skill_changed");
    report.changed = label(recheck);
    writeFileSync(path, issue.body);
    const revoked = call(8, "codex","auto");
    await waiting(1);
    await app.revoke("codex");
    release();
    const invalid = await revoked;
    report.revoked = label(invalid);
    assert.equal(invalid.code, 401);
    const delayed = call(9);
    await waiting(1);
    const slow = await delayed;
    report.timeout = label(slow);
    assert.equal(label(slow), "no_preload");
    await waiting(0);
    const recovery = call(10);
    await waiting(1);
    release();
    assert.equal((await recovery).json.result.skill, "issue-triage");
    const rows = app.db(db=>db.prepare("SELECT stage,outcome,attempts,failed,timed_out FROM decision_measurement ORDER BY rowid").all());
    report.timedOut = rows.filter(r=>r.timed_out===1).length;
    assert.equal(report.timedOut,1);
    report.activated=app.db(db=>db.prepare("SELECT count(*) n FROM skill_activation").get().n);
    assert.equal(report.activated,6);
    assert(!readFileSync(join(app.dir,"preload.jsonl"),"utf8").includes("Review support"));
  } finally {release(); await app.stop();}
  unlinkSync(join(app.dir, "hint.json"));
  await app.start(configEnv);
  try {
    for(let i=0;i<60;i++) {
      const r=await call(100+i,"claude","skip");
      assert.equal(label(r),"hint_not_configured");
    }
    const last=await call(160,"claude","skip");
    report.limit=label(last);
    assert.equal(report.limit,"hint_busy");
  } finally {release(); await app.stop();}
  return report;
}
try {
  for (const kind of process.argv.includes("--reference")?["node"]:["node","blood"]) {
    records[kind] = await scenario(kind);
    console.log(kind, records[kind]);
  }
} finally {release();provider.closeAllConnections();provider.close();}
if(output) {
  mkdirSync(output,{recursive:true});
  writeFileSync(join(output,"deferred.json"),JSON.stringify(records,null,2)+"\n");
}
if (records.blood) {
  const withoutTiming=({ping_ms,...rest})=>rest;
  assert.deepEqual(withoutTiming(records.node),withoutTiming(records.blood));
}
