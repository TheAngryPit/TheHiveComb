import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createFixture,rpc,tool,view} from "./fixture.mjs";

using f=createFixture();
const folders=Array.from({length:160},(_,i)=>"folder-"+String(i).padStart(3,"0"));
const names=folders.map((_,i)=>"record-"+String(i).padStart(3,"0"));
names[0]=folders[1];
names[118]=names[119];
for (const [i,name] of names.entries()) {
  const extra=i===147?"disable-model-invocation: true\n":i===146?"user-invocable: false\n":"";
  f.add(name,"Auditing journal number "+i,"Open journal "+i,extra,folders[i]);
}
const data={};
for(const kind of process.argv.includes("--reference")?["node"]:["node","blood"]){
  const app=await f.instance(kind);
  const receipts=[];
  await app.start();
  try {
    async function check(filter,host="openclaw") {
      const arg={_meta:{[view]:filter}};
      const a=await app.request(rpc("theangryskills/library",arg),{host});
      const b=await app.request(tool("search",{query:"auditing journal"},arg),{host});
      receipts.push(createHash("sha256").update(JSON.stringify([a,b])).digest("hex"));
      const list=a.json.result.skills;
      assert.equal(list.length,b.json.result.structuredContent.total_skills);
      return list.map(x=>x.folder).sort();
    }
    await app.scope(folders);
    assert.deepEqual(await check({only:[]}),[]);
    assert.deepEqual(await check({except:folders}),[]);
    for(const n of [31,32,33,63,64,65,112,160]){
      const only=folders.slice(0,n);
      assert.deepEqual(await check({only}),only);
      assert.deepEqual(await check({only:only.concat(only)}),only);
      const except=[...only].reverse();
      assert.deepEqual(await check({only:folders,except}),folders.slice(n));
      assert.deepEqual(await check({only:folders,except:except.concat(except)}),folders.slice(n));
    }
    const automatic=await check({only:names,model_invocable:true});
    assert.equal(automatic.length,159);
    assert(!automatic.includes(folders[147]));
    assert.equal((await check({only:names,user_invocable:true})).length,159);
    assert.deepEqual(await check({only:folders,except:[...folders.slice(2),folders[1]]}),[]);
    assert.deepEqual(await check({only:names.slice(2),except:names.slice(3)}),[folders[2]]);
    assert.deepEqual(await check({only:folders,except:[...names.slice(2),null]}),[]);
    assert.deepEqual(await check({only:[...Array(4001).fill(names[2])]}),[]);
    await app.scope(folders.slice(80));
    assert.deepEqual(await check({only:folders}),folders.slice(80));
    assert.deepEqual(await check({only:folders},"claude"),folders);
    await app.scope([]);
    assert.deepEqual(await check({only:folders}),[]);
    await app.scope(folders.slice(0,40));
    assert.deepEqual(await check({only:folders}),folders.slice(0,40));
  } finally {await app.stop();}
  data[kind]=receipts;
  console.log(kind,receipts.length,"pairs of library and search responses");
}
if(data.blood)assert.deepEqual(data.blood,data.node);
