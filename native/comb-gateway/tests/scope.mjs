import assert from "node:assert/strict";
import {createFixture, tool, view} from "./fixture.mjs";

using f = createFixture();
f.add("permitted","Local quick reference.","EXPECTED");
const unusual = [
  ["long-folder","a".repeat(201)],["backslash","a\\b"],["control","a\u0001b"],
];
for (const [name,folder] of unusual) f.add(name, "Check this example.", "EXCLUDED-"+name, "", folder);
f.add("last-legal","Maximum length folder.","EXPECTED","","b".repeat(200));
const reports = {};
for (const kind of ["node","blood"]) {
  const app = await f.instance(kind);
  const names = ["permitted","last-legal",...unusual.map(([name])=>name)];
  await app.start();
  try {
    async function probe(only) {
      const row=[];
      for (const name of names) {
        const options=only?{_meta:{[view]:{only}}}:{};
        const response=await app.request(tool("load",{name},options));
        const result=response.json.result.structuredContent;
        row.push(result.status);
      }
      return row;
    }
    await app.scope(["permitted","b".repeat(200),...unusual.map(([,folder])=>folder)],"openclaw",["unclassified","made-up"]);
    const scoped=await probe();
    const filtered=await probe(["permitted","long-folder","control"]);
    await app.scope([]);
    const denied=await probe();
    reports[kind]={scoped,filtered,denied};
    console.log(kind,reports[kind]);
  } finally {await app.stop();}
}
assert.deepEqual(reports.node.scoped,["ok","ok","not_found","not_found","not_found"]);
assert.deepEqual(reports.node.filtered,["ok","not_found","not_found","not_found","not_found"]);
assert(reports.node.denied.every(status=>status==="not_found"));
assert.deepEqual(reports.blood,reports.node);
