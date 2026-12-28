import assert from "node:assert/strict";
import {chmodSync, existsSync, writeFileSync, mkdirSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {createFixture,populate,rpc,tool,modern} from "./fixture.mjs";

// A maintenance sweep can briefly take the writer lock after the first receipt.
// Yield to the other fixtures while acquiring the test lock.
async function acquireBlocker(db) {
  const deadline=performance.now()+3000;
  for (;;) {
    try {
      db.exec("BEGIN IMMEDIATE");
      return;
    } catch(error) {
      if(error.code!=="ERR_SQLITE_ERROR" || (error.errcode & 255)!==5) throw error;
      const left=deadline-performance.now();
      if(left<=0) throw error;
      await delay(Math.min(25,left));
      if(performance.now()>=deadline) throw error;
    }
  }
}

using f = createFixture();
populate(f);
async function run(kind, mode) {
  const app = await f.instance(kind,kind+"-"+mode);
  const load = async id => {
    const r=await app.request(tool("load",{name:"issue-triage"},{_meta:{session_id:id,tool_call_id:id,run:id}}));
    assert.equal(r.json.result.structuredContent.status,"ok");
  };
  const path=join(app.dir,"usage.sqlite");
  const journal=()=>app.db(db=>db.prepare("SELECT session_id FROM skill_activation WHERE delivered=1 ORDER BY rowid").all().map(row=>row.session_id));
  const settled={};
  async function waitForWrite(id, prior) {
    const start=performance.now();
    const expected=[...prior,id];
    await delay(50);
    for(;;) {
      const elapsed=performance.now()-start;
      let current;
      try {
        const available=prior.length>0 || (existsSync(path) && app.db(db=>db.prepare("SELECT 1 FROM sqlite_schema WHERE name='skill_activation'").get()));
        current=available ? journal() : [];
      } catch(error) {
        if(error.code!=="ERR_SQLITE_ERROR" || (error.errcode & 255)!==5 || elapsed>=4000)throw error;
        await delay(25);
        continue;
      }
      if(current.length!==prior.length || elapsed>4000) {
        assert.deepEqual(current,expected,kind+" "+mode+" "+id);
        assert(elapsed<=4000,"settle timeout");
        settled[id]=Math.round(elapsed);
        return current;
      }
      assert.deepEqual(current,prior,"Unexpected receipt before "+id);
      await delay(25);
    }
  }
  await app.start();
  try {
    await load("initial");
    await waitForWrite("initial",[]);
  } finally {await app.stop();}
  assert.deepEqual(journal(),["initial"]);
  if(mode==="startup")chmodSync(path,0o644);
  await app.start();
  const wall=[];
  try {
    if(mode==="startup") {
      await load("not-private");
      const barrier=await app.request(modern("skills/list"));
      assert(Array.isArray(barrier.json.result?.skills));
      assert.deepEqual(journal(),["initial"]);
      chmodSync(path,0o600);
    } else {
      await load("unlocked");
      await waitForWrite("unlocked",["initial"]);
      const blocker=new DatabaseSync(path);
      try {
        await acquireBlocker(blocker);
        try {
          for(let i=0;i<4;i++) {
            const begin=performance.now();
            await load("busy-"+i);
            const ping=await app.request(rpc("ping"));
            assert.equal(ping.code,200);
            wall.push(+(performance.now()-begin).toFixed(2));
          }
        } finally {blocker.exec("ROLLBACK");}
      } finally {blocker.close();}
    }
    const before=journal();
    await load("cooldown");
    await delay(100);
    const during=journal();
    await delay(60400);
    await load("recovered");
    const after=await waitForWrite("recovered",before);
    return {kind,mode,before,during,after,wall,settled};
  } finally {
    await app.stop();
    if(Object.hasOwn(settled,"recovered")) {
      assert.deepEqual(journal(),mode==="startup"?["initial","recovered"]:["initial","unlocked","recovered"]);
    }
  }
}
const results=await Promise.all(["node","blood"].flatMap(kind=>["startup","contention"].map(mode=>run(kind,mode))));
console.log(JSON.stringify(results));
if (process.env.COMB_EVIDENCE) {
  mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
  writeFileSync(join(process.env.COMB_EVIDENCE,"recovery.json"), JSON.stringify(results,null,2)+"\n");
}
for(const {mode,before,during,after} of results){
  assert.deepEqual(before,mode==="startup"?["initial"]:["initial","unlocked"]);
  assert.deepEqual(during,before);
  assert.deepEqual(after,[...before,"recovered"]);
}
