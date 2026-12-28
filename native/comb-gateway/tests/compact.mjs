import assert from "node:assert/strict";
import {createFixture,rpc,view} from "./fixture.mjs";

using f=createFixture();
f.add("visible","A visible capability","Visible instructions.");
f.add("hidden","A hidden capability","Hidden instructions.");
const app=await f.instance("blood");
await app.start();
try {
  async function library(params={}) {
    const r=await app.request(rpc("theangryskills/library",params));
    assert.equal(r.code,200);
    return r.json.result;
  }
  const original=await library();
  const projected=await library({projection:"names"});
  assert.equal(projected.projection,"names");
  assert.deepEqual(projected.names,original.skills.map(s=>s.name));
  assert.equal(projected.total_skills,original.total_skills);
  assert.equal(projected.openclaw_selection_only,true);
  assert(!("skills" in projected));
  assert.deepEqual(await library(),original);
  const restricted=await library({projection:"names",_meta:{[view]:{only:["visible"]}}});
  assert.deepEqual(restricted.names,["visible"]);
  assert.equal(restricted.total_skills,1);
  await app.scope(["hidden"]);
  assert.deepEqual((await library({projection:"names"})).names,["hidden"]);
  assert.deepEqual((await library({projection:"names",_meta:{[view]:{only:["visible"]}}})).names,[]);
  await app.scope([]);
  assert.deepEqual((await library({projection:"names"})).names,[]);
  await app.revoke("openclaw");
  assert.equal((await app.request(rpc("theangryskills/library",{projection:"names"}))).code,401);
  console.log("compact catalog preserves scope, view, revocation and the full catalog");
} finally {await app.stop();}
