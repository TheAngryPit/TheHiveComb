import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {join} from "node:path";
import {writeFileSync} from "node:fs";
import {createFixture,rpc,tool,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

using f=createFixture();
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const groups=[];
const calls=[];
const issues=[];
const provider=createServer(async(req,res)=>{
  let raw="";
  for await (const chunk of req) raw+=chunk;
  const body=JSON.parse(raw);
  const {questions,state}=body;
  const labels=Object.keys(questions.pick_a.criteria);
  const detailed=labels.filter(name=>state.skills[name].use_when);
  for(const name of labels){
    const t=state.skills[name];
    const expected=name==="replica"?name:(t.use_when??name);
    if(questions.pick_a.criteria[name]!==expected || questions.pick_b.criteria[name]!==expected)issues.push(name);
  }
  calls.push({hash:hash(body),labels,detailed});
  res.end(JSON.stringify(fixtureAnswer(body,{skill:labels[0]})));
});
for(const [prefix,key] of [["amber","observatory"],["river","orchestra"]]){
  const names=[];
  for(let i=0;i<36;i++){
    const name=prefix+"-"+String(i).padStart(2,"0");
    const folder="drawer-"+prefix+"-"+String(90-i);
    const trigger=i<15?key+" calibrate":i<22?key:"material";
    const terms=i>=22?"research":i%3===0?"plan":"research";
    f.add(name,"Perform specialized "+trigger+" work. Capture "+terms+" facts carefully. Use when selected for "+name+". Not for publication.",
      "Use the procedure "+name+".","metadata:\n  type: research-knowledge\n",folder);
    names.push(name);
  }
  groups.push(names);
}
f.add("telescope","Prepare a sidereal ephemeris for distant stars. Use when tracking constellations.","Check polar alignment.");
f.add("replica","Duplicate name from the north. Use when observing northern plains.","North.","","copy-north");
f.add("replica","Duplicate name from the south. Use when observing southern plains.","South.","","copy-south");
const [a,b]=groups;
const cases=[
  ["focused",["telescope"],"Prepare a sidereal ephemeris for tracking constellations."],
  ["unrelated",["telescope"],"Organize the workshop schedule and attendance."],
  ["left",a,"Calibrate the observatory"],
  ["right",b,"Calibrate the orchestra"],
  ["same",[...b].reverse(),"Calibrate the orchestra"],
  ["overlap",a.slice(8).concat(b.slice(0,8)),"Calibrate the observatory"],
  ["partial",["telescope",...a.slice(0,24)],"Prepare a sidereal ephemeris for tracking constellations."],
  ["restore",a,"Calibrate the observatory"],
  ["duplicate",["replica"],"Observe the northern plains using the replica"]
];
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
try{
  for(const rosetta of [false,true]){
    const results={};
    for(const kind of ["node","blood"]){
      const app=await f.instance(kind,kind+"-"+rosetta);
      const key=join(app.dir,"provider.key");
      writeFileSync(key,"synthetic",{mode:0o600});
      writeFileSync(join(app.dir,"preload.json"),JSON.stringify({
        provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:url,compact:true,shortlist:true,progressive:true
      }),{mode:0o600});
      await app.start(rosetta?{THEHIVECOMB_ROSETTA:"1"}:{});
      const rows={};
      try{
        await app.request(tool("catalog",{}));
        for(const [id,only,message] of cases){
          const offset=calls.length;
          const params={message,session_id:"session-"+id,run:"run",preload:"only",_meta:{[view]:{agent:id==="right"?"other":"worker",only}}};
          const {code,json}=await app.request(rpc("theangryskills/hint",params));
          assert.equal(code,200);
          const fresh=calls.slice(offset);
          assert.equal(fresh.length,1,id);
          const item=fresh[0];
          assert.deepEqual(issues,[],id);
          assert.deepEqual([...item.labels].sort(),[...only].sort(),id);
          const {action,skill,why,status}=json.result;
          rows[id]={...item,action,skill,why,status};
        }
        assert.equal(rows.focused.detailed.length,1);
        assert.equal(rows.unrelated.detailed.length,0);
        assert.equal(rows.left.detailed.length,rosetta?17:20);
        assert.equal(rows.right.detailed.length,rosetta?17:20);
        assert.equal(rows.same.hash,rows.right.hash);
        assert.equal(rows.left.hash,rows.restore.hash);
        const selected=rosetta?[...a.slice(0,15),a[16],a[17]]:[...a.slice(0,18),a[19],a[20]];
        assert.deepEqual(rows.left.detailed,selected);
        assert.equal(rows.partial.detailed.length,1);
        assert.notEqual(rows.overlap.hash,rows.left.hash);
      }finally{await app.stop();}
      results[kind]=rows;
    }
    assert.deepEqual(results.blood,results.node);
    console.log("Matching provider requests and decisions",rosetta?"rosetta":"standard",
      Object.entries(results.node).map(([id,row])=>id+"="+row.detailed.length+"/"+row.labels.length).join(" "));
  }
}finally{
  provider.closeAllConnections();
  provider.close();
}
