import assert from "node:assert/strict";
import {writeFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import {createFixture,tool} from "./fixture.mjs";
const names=["z","ä","Äst","ø","Árvore","ß","ss","t2","t11","ü","Über","Å","à","あ","汉","a\u0308"];
using f=createFixture();
for(const [i,name] of names.entries()){
 const {dir}=f.add(name,"Local reference sheet.","Look at the records.","","record-"+i);
 if(!i)for(const [j,label] of names.entries())writeFileSync(join(dir,label+"-"+j+".txt"),label);
}
const conflicts=[
 {LANG:"en_US.UTF-8"},
 {LANG:"sv_SE.UTF-8"},
 {LANG:"de_DE.UTF-8"},
 {LC_MESSAGES:"sv_SE.UTF-8"},
 {LC_CTYPE:"sv_SE.UTF-8"},
 {LC_COLLATE:"sv_SE.UTF-8"},
 {LC_ALL:"en_US.UTF-8",LC_MESSAGES:"sv_SE.UTF-8"},
 {LC_ALL:"sv_SE.UTF-8",LC_MESSAGES:"en_US.UTF-8"},
 {LANG:"pt_PT.UTF-8"},
 {LANG:"C.UTF-8"}
];
const mismatch=[],runs=[];
for(const [i,env] of conflicts.entries()){
 const pair=[];
 for(const kind of ["node","blood"]){
  const app=await f.instance(kind,kind+"-"+i);
  await app.start(env);
  try{
   const call=async(name,args)=>(await app.request(tool(name,args))).json.result.structuredContent;
   const lookup=await call("search",{query:"Local reference sheet",limit:30});
   const catalog=await call("catalog",{category:"unclassified",limit:50});
   const read=await call("describe",{name:"record-0"});
   const fields={
    catalog:catalog.skills.map(x=>x.name),
    search:lookup.candidates.map(x=>x.name),
    resources:read.candidate.resources.map(x=>x.path)
   };
   assert.equal(fields.catalog.length,names.length);
   assert(fields.search.length>=10);
   assert.equal(fields.resources.length,names.length);
   pair.push(fields);
  } finally {await app.stop();}
 }
 for(const field of Object.keys(pair[0]))try{assert.deepEqual(pair[0][field],pair[1][field])}catch{mismatch.push([i,field])}
 runs.push({env,node:pair[0],blood:pair[1]});
}
const afterZ=i=>runs[i].node.catalog.indexOf("ä")>runs[i].node.catalog.indexOf("z");
assert.notEqual(afterZ(0),afterZ(1));
if(process.env.COMB_EVIDENCE){
 mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
 writeFileSync(join(process.env.COMB_EVIDENCE,"locale.json"),JSON.stringify({runs,mismatch},null,2));
}
console.log(conflicts.length,"locales,",mismatch.length,"ordering mismatches",JSON.stringify(mismatch));
assert.deepEqual(mismatch,[]);
