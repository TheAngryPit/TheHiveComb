import assert from "node:assert/strict";
import {writeFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import {createFixture,modern} from "./fixture.mjs";
using f=createFixture();
const probes=[];
function add(name,yaml) {
  const skill="case-"+name;
  probes.push(skill);
  f.add(skill,"Review the local support queue.","Work on the next step.",yaml+"\n");
}
add("root","? [a, b]\n: value");
add("shadow","a: &foo one\nb: *foo\nc: &foo two\nd: *foo");
add("nested","a: &foo one\nb: [&inside [*foo], &foo two, *foo]\nc: *inside");
add("timestamp","a: !!timestamp 9999-12-31T23:59:59-05:00");
add("ancient","a: !!timestamp 0095-10-12T08:13:59-01:00");
add("merge","a: &x {b: baz}\nx: {<<: *x, t: 1}");
add("weighted","a: &tag [east,west]\nb: ["+Array(98).fill("*tag").join(",")+"]");
add("escaped-keys",'v: {["\\u2028"]: x, ["\\u2029"]: y}');
add("disjoint","v: [\uE0FF1, \uE000, \uE001, \u2028, '\u2029', '\u0085']");
add("escaped-marker",'v: ["\\uE0FF1", "\\U0000E0ff2", "\\ue001", "\u2029"]');
add("marker-without-break",'v: ["\\ue0ff1", "\uE0FF2", "\\U0000E0FF3"]');
add("aliased","a: &foo one\u2028two\nb: *foo\nc: &foo 'three\u0085four'\nd: *foo");
add("all-old-markers","v: '\u0085\uE0FD1\uE0FE2\uE0FF3'");
add("markers-escaped",'v: ["\\U0003000A1", "\\U000300002", "\u{30001}3", "\\U00030002", "\u0085\u2028\u2029"]');
add("marker-anchor","v: &old one\u2028 \u{30000}\nt: *old\nw: &old two\u0085\u{30001}\ny: *old");
add("long-key",("k".repeat(900)+"\u2028".repeat(95)+"k")+": single");
add("long-value","v: '"+"\u{30000}\u2028\u0085\u2029".repeat(250)+"'");
const cps=[0xa0,0x85,0xe9,0x378,0x5d0,0x60c,0x7ff,0x800,0x1680,0x180e,0x2000,0x200b,0x2028,0x2029,0x202e,0x2060,0x3000,0x3042,0x732b,0xfeff,0xfffd,0x1f642,0x10ffff];
for(const cp of cps){
  const c=String.fromCodePoint(cp);
  for(const [style,text] of Object.entries({plain:c,single:"'"+c+"'",double:JSON.stringify(c)})) {
    add("u"+cp.toString(16)+"-"+style,"v: {["+text+"]: x}");
  }
}
const results={};
for(const kind of ["node","blood"]){
  const app=await f.instance(kind);
  const rows={};
  await app.start();
  try{
    for(const key of probes){
      const response=await app.request(modern("skills/get",{uri:"skill://"+key+"/SKILL.md"}));
      rows[key]=response.json;
    }
  } finally {await app.stop();}
  results[kind]=rows;
}
assert.equal(results.node["case-shadow"].result.skill.frontmatter.b,"one");
assert.equal(results.node["case-shadow"].result.skill.frontmatter.d,"two");
for(const name of ["all-old-markers","markers-escaped","marker-anchor","long-key","long-value"])
  assert(results.node["case-"+name].result?.skill?.frontmatter,"fixture must be valid in main: "+name);
const mismatches=[];
for(const key of probes)try{assert.deepEqual(results.blood[key],results.node[key]);}
catch {mismatches.push({key,expected:results.node[key].result?.skill?.frontmatter,result:results.blood[key]?.error??results.blood[key].result?.skill?.frontmatter});}
console.log("Accepted with equivalent metadata or same error",probes.length-mismatches.length,"of",probes.length);
console.log("Differences",mismatches.map(x=>x.key));
if(process.env.COMB_EVIDENCE){
 mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
 writeFileSync(join(process.env.COMB_EVIDENCE,"metadata-parity.json"),JSON.stringify({count:probes.length,mismatches},null,2));
}
assert.deepEqual(mismatches,[]);
