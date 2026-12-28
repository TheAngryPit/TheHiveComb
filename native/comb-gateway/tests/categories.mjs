import assert from "node:assert/strict";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {base,createFixture,tool} from "./fixture.mjs";

const {categories,unclassified}=await import(pathToFileURL(join(base,"dist/src/vault/categories.js")));
using f=createFixture();
const names=[];
function offer(name,description="neutral",fields="",folder=name){
  f.add(name,description,"Example "+name,fields,folder);
  names.push(name);
}
let n=0;
for(const {keywords} of categories){
  for(const keyword of keywords){
    const safe=keyword.replace(/[^a-z0-9-]/g,"-");
    offer("single-"+n+"-"+safe);
    offer("repeat-"+n,[keyword,keyword,keyword,keyword].join(" "));
    n++;
  }
}
offer("land");
offer("landing-design");
offer("merge-merge-review");
offer("merge-review","Reviewing reviews reviewed");
offer("neutral","Designing layout css");
offer("neutral-alt","No match","","spec-zz");
offer("review-typed","Neutral","metadata:\n  type: git-ci-release\n");
offer("review-pinned","Neutral","metadata:\n  type: git-ci-release\n");
const all={};
for(const kind of ["node","blood"]){
  const app=await f.instance(kind);
  writeFileSync(join(app.dir,"types.json"),JSON.stringify({
    schema_version:"theangryskills.skill-types.v1",
    entries:{"folder:review-pinned":{category:"mobile-native",source:"operator",model:null,at:0}}
  }),{mode:0o600});
  await app.start();
  try{
    const rows={};
    const pages=[];
    for(const category of [...categories.map(x=>x.id),unclassified]){
      let offset=0;
      for(;;){
        const {code,json}=await app.request(tool("catalog",{category,offset,limit:17}));
        assert.equal(code,200);
        const page=json.result.structuredContent;
        assert.equal(page.category,category);
        assert.equal(page.offset,offset);
        assert.equal(page.total,page.skills.length+offset+page.remaining);
        pages.push(page);
        for(const entry of page.skills){
          assert(!Object.hasOwn(rows,entry.name));
          rows[entry.name]=[category,entry.source];
        }
        if(!page.remaining)break;
        assert(page.skills.length);
        offset+=page.skills.length;
      }
    }
    assert.deepEqual(Object.keys(rows).sort(),[...names].sort());
    assert.deepEqual(rows.land,[unclassified,"none"]);
    assert.deepEqual(rows["landing-design"],["frontend-design","rule"]);
    assert.deepEqual(rows["merge-merge-review"],[unclassified,"none"]);
    assert.deepEqual(rows["merge-review"],["code-review-qa","rule"]);
    assert.deepEqual(rows.neutral,["frontend-design","rule"]);
    assert.deepEqual(rows["neutral-alt"],["planning-specs","rule"]);
    assert.deepEqual(rows["review-typed"],["git-ci-release","declared"]);
    assert.deepEqual(rows["review-pinned"],["mobile-native","operator"]);
    all[kind]={rows,pages};
  }finally{await app.stop();}
}
assert.deepEqual(all.blood,all.node);
console.log("Equal categories, sources and pages",names.length,all.node.pages.length,"keywords",n);
