import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync,writeFileSync,symlinkSync} from "node:fs";
import {join} from "node:path";
import {createFixture,rpc,tool,modern} from "./fixture.mjs";

using f=createFixture();
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function file(name,bytes) {
  const dir=join(f.vault,name);
  mkdirSync(dir);
  writeFileSync(join(dir,"SKILL.md"),bytes);
  return dir;
}
const middle=file("middle","---\ndescription: Check the storm forecast.\n---\nConfirm both stations.");
symlinkSync(middle,join(f.vault,"aaa"));
symlinkSync(middle,join(f.vault,"zzz"));
const bytesCases=new Map([
  ["controls",Buffer.from([0,1,10,65,126,127])],
  ["latin-high",Buffer.from([0,127,128,195,169,255])],
  ["accented",Buffer.from("Ler amanhã 📚 às três.")],
  ["at-boundary",Buffer.concat([Buffer.alloc(64,97),Buffer.from([128])])]
]);
for (const [name,bytes] of bytesCases)file(name,bytes);
file("empty",Buffer.alloc(0));
file("exact",Buffer.alloc(1048576,0x78));
file("beyond",Buffer.alloc(1048577,0x78));
f.add("landing","land landing","A runway.");
f.add("land-landing","landing land landing land","A landing strip.");
f.add("land-design","design design design","A sketch.");
const bundle=f.add("regular","Work with files.","Check the instructions.");
writeFileSync(join(bundle.dir,"blank.txt"),Buffer.alloc(0));
writeFileSync(join(bundle.dir,"exact.txt"),Buffer.alloc(1048576,65));
const annex=f.add("illustrated","Check the images.","Look at the diagram.");
writeFileSync(join(annex.dir,"large.svg"),Buffer.alloc(1048576,65));
const results=[];
for(const kind of ["node","blood"]){
  const app=await f.instance(kind);
  const values=[];
  const one=async(input)=>{
    const row=await app.request(input);
    assert.equal(row.code,200);
    values.push(hash(row));
    assert(!row.json.error);
    return row.json.result.structuredContent??row.json.result;
  };
  writeFileSync(join(app.dir,"types.json"),JSON.stringify({
    schema_version:"theangryskills.skill-types.v1",
    entries:{"folder:aaa":{category:"mobile-native",source:"operator",model:null,at:1}}
  }),{mode:0o600});
  await app.start();
  try{
    const list=await one(rpc("theangryskills/library"));
    assert.equal(list.scan_complete,false);
    assert.equal(list.total_skills,8+bytesCases.size);
    assert.equal(list.skills.filter(x=>x.name==="middle").length,1);
    assert(!list.skills.some(x=>["aaa","zzz","beyond"].includes(x.name)));
    const found=await one(tool("search",{query:"storm forecast"}));
    assert.equal(found.candidates[0].name,"middle");
    assert.equal(found.candidates[0].category,"mobile-native");
    assert.equal((await one(tool("load",{name:"empty"}))).body,"");
    assert.equal((await one(tool("load",{name:"exact"}))).body.length,1048576);
    assert.equal((await one(tool("load",{name:"beyond"}))).status,"not_found");
    for(const [name,bytes] of bytesCases) {
      const loaded=await one(tool("load",{name}));
      const digest=createHash("sha256").update(bytes.toString("latin1")).digest("hex");
      const handle=createHash("sha256").update(join(f.vault,name)+"\0"+digest).digest("hex");
      assert.equal(loaded.handle,"v:"+handle.slice(0,24));
      assert.equal(loaded.revision,digest.slice(0,32));
      assert.equal(loaded.body,bytes.toString("utf8"));
    }
    const reference=await one(tool("load",{name:"regular"}));
    assert.equal(reference.resources.length,2);
    for(const entry of reference.resources)await one(tool("read_resource",{handle:entry.handle}));
    const rejected=await app.request(modern("skills/get",{uri:"skill://regular/SKILL.md"}));
    assert.equal(rejected.json.error?.code,-32602);
    values.push(hash(rejected));
    await one(modern("skills/get",{uri:"skill://illustrated/SKILL.md"}));
    await app.scope(["aaa"]);
    const selection=await one(rpc("theangryskills/library"));
    assert.equal(selection.total_skills,0);
    await app.scope(["middle"]);
    assert.equal((await one(rpc("theangryskills/library"))).total_skills,1);
  } finally {await app.stop();}
  results.push(values);
}
assert.deepEqual(...results);
console.log(results[0].length,"matching reads, canonical folder, category override, scope and exact size boundaries.");
