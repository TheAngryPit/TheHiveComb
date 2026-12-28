import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
const repo = realpathSync(join(import.meta.dirname,"../../.."));
const tests = import.meta.dirname;
const { createFixture, populate, tool } = await import(pathToFileURL(join(tests,"fixture.mjs")));
const { UsageStore } = await import(pathToFileURL(join(process.env.COMB_BASE,"dist/src/gateway/usage.js")));
const pilotCommit = "fb4727c6e52ef71a6356f6d7b9d3e28f7e739aa6";
const commits = [
 ["9598fe3d5ae39a458277d3f8a51cddd9d6d12e2b",6],
 ["cef9fa72a1194ada1dbf81ad14eb1b2f196a5582",7],
 ["684ed2fea230bbb1d6f404fedf4ec8847f8ed340",8],
 ["aa99767940391a8f142689b8131ee1533b358f40",8],
 [pilotCommit,9],
];
function importStore(commit, root) {
 const archive=execFileSync("git",["--no-replace-objects","-C",repo,"archive",commit,"src"],{maxBuffer:24*1024*1024});
 execFileSync("tar",["-xf","-","-C",root],{input: archive});
 writeFileSync(join(root,"package.json"),JSON.stringify({type:"module"}));
 execFileSync(join(process.env.COMB_BASE,"node_modules/.bin/tsc"),["--ignoreConfig","--noCheck","--target","es2023","--module","nodenext","--outDir","out","--rootDir","src","src/gateway/usage.ts"],{cwd:root,stdio:"inherit"});
 return import(pathToFileURL(join(root,"out/gateway/usage.js")));
}
using pilotBuild = mkdtempDisposableSync(join(tmpdir(), "comb-pilot-"));
const pilot = await importStore(pilotCommit, pilotBuild.path);
for (const [commit,version] of commits) {
 for (const viaPilot of version === 9 ? [false] : [false, true]) {
 const target = viaPilot || version === 9 ? 9 : 8;
 using build=mkdtempDisposableSync(join(tmpdir(),"comb-history-"));
 const old=version === 9 ? pilot : await importStore(commit,build.path);
 using fixture=createFixture();
 populate(fixture);
 const app=await fixture.instance("blood");
 const dbFile=join(app.dir,"usage.sqlite");
 const historical=await old.UsageStore.openWritable(app.dir);
 assert.equal(historical.version,version);
 const use={host:"codex",folder:"legacy",hash:"a".repeat(32),op:"load"};
 historical.record(use);
 if(version>=7) historical.recordActivation({host:"codex",harness:fixture.credentials.codex.id,folder:"legacy",agent:"abc",run:"t1",revision:"sha256:"+"b".repeat(64),activation:"11111111-1111-4111-8111-111111111111",source:"native_read",delivered:true,toolCall:"first"});
 historical.close();
 const db=new DatabaseSync(dbFile,{readOnly:true});
 const legacy=db.prepare("SELECT * FROM skill_use").get();
 assert.equal(legacy.folder,"legacy");
 const receipt=version>=7 ? db.prepare("SELECT * FROM skill_activation").get() : null;
 if(version>=7) assert.equal(receipt.delivered,1);
 assert.equal(db.prepare("PRAGMA user_version").get().user_version, version);
 db.close();
 if (viaPilot) {
   const migrated = await pilot.UsageStore.openWritable(app.dir);
   try { assert.equal(migrated.version, 9); }
   finally { migrated.close(); }
 }
 for (let i=0;i<2;++i){
  await app.start();
  try {
   const result=await app.request(tool("load",{name:"issue-triage"}));
   assert.equal(result.json.result.structuredContent.status,"ok");
  } finally {await app.stop();}
  const check=new DatabaseSync(dbFile,{readOnly:true});
  assert.equal(check.prepare("PRAGMA user_version").get().user_version,target);
  assert.equal(check.prepare("SELECT count(*) AS n FROM skill_use").get().n,2+i);
  assert.equal(check.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  check.close();
 }
 const ref=await UsageStore.openWritable(app.dir);
 assert.equal(ref.version,target);
 ref.record({...use,folder:"back"});
 ref.close();
 const now=new DatabaseSync(dbFile,{readOnly:true});
 assert.equal(now.prepare("PRAGMA user_version").get().user_version,target);
 const events=now.prepare("SELECT * FROM skill_use ORDER BY rowid").all();
 assert.deepEqual(events.map(x=>x.folder),["legacy","issue-triage","issue-triage","back"]);
 for(const [k,v] of Object.entries(legacy))assert.equal(events[0][k],v,k);
 if(receipt){
   const kept=now.prepare("SELECT * FROM skill_activation WHERE id=?").get(receipt.id);
   for(const [k,v] of Object.entries(receipt))assert.equal(kept[k],v,k);
   if(version===7)assert.equal(kept.revision_status,"unknown");
 }
 assert.equal(now.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
 now.close();
 console.log(commit,"v"+version,viaPilot?"via pilot":"direct","to v"+target+", 2 gateway restarts, Node resumed, usage preserved, receipts="+Number(Boolean(receipt)), "integrity ok");
 }
}
