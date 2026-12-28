import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {base,createFixture,populate} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

const flags={THEHIVECOMB_ROSETTA:"1",THEHIVECOMB_ROSETTA_FAST:"1",THEHIVECOMB_ROSETTA_SELECTIVE:"1"};
Object.assign(process.env,flags);
delete process.env.THEHIVECOMB_ROSETTA_LOCALES;
const pluginPath=process.env.COMB_PLUGIN??join(base,"integrations/openclaw/index.js");
const source=readFileSync(pluginPath);
assert.deepEqual(source,readFileSync(join(base,"integrations/openclaw/index.js")));
const {default:plugin}=await import(pathToFileURL(pluginPath));
const mod=key=>import(pathToFileURL(join(base,"dist/src",key+".js")));
const {writeTerms}=await mod("vault/terms");
const {OwnerVault}=await mod("vault/skills");
const hash=v=>createHash("sha256").update(v).digest("hex");
const key="fake-local-evaluation";
const rounds=Number(process.argv[2]??1);
assert(Number.isInteger(rounds)&&rounds>0&&rounds<=20);
const reference=process.argv.includes("--reference");
const size=Number(process.env.COMB_DISCOVERY_SIZE??227);
assert(Number.isInteger(size)&&size>=227&&size<=2000);
const refresh=process.env.COMB_TEST_REFRESH==="1";
const previous=process.env.COMB_ALTERNATE;
const binary=process.env.COMB_BINARY;
assert(!(reference&&previous));
const reports=[];
const probes=[];
const clock=()=>process.hrtime.bigint();
const now=(from)=>Number(clock()-from);
const languages=["EN","PT","DE"];
const terms=["triage incoming support tickets","triar incidentes de suporte","Ersteinschätzung von Supportanfragen"];
const calls=[];
let outstanding;
const provider=createServer(async(req,res)=>{
  assert(outstanding);
  const started=clock();
  let raw="";
  for await (const chunk of req)raw+=chunk;
  assert.equal(req.headers.authorization,"Bearer "+key);
  const body=JSON.parse(raw);
  const items=Object.keys(body.questions.pick_a?.criteria??{});
  assert(!items.includes("deploy"));
  assert(items.length<=200);
  const target="issue-triage";
  calls.push({type:outstanding.kind,items,bytes:Buffer.byteLength(raw),sha:hash(JSON.stringify([body.state,body.questions,body.model])),start:now(outstanding.t)});
  const answer=fixtureAnswer(body,{skill:target});
  res.end(JSON.stringify(answer));
  calls.at(-1).fixture_ns=now(started);
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
using f=createFixture();
const issue=populate(f);
const ids=["issue-triage","factura","deploy","background"];
for(let i=0;i<size-4;i++) {
  const name="archive-"+String(i).padStart(3,"0");
  ids.push(name);
  f.add(name, "Classify historical photograph collection "+i+". Use only with a matching archival folder.","Write to the private contact sheet after consent.");
}
const vault=new OwnerVault(f.vault,undefined,undefined,true);
await vault.refresh(true);
assert.equal(vault.all().length,size);
const target=vault.all().find(s=>s.name==="issue-triage");
const pct=(times,p)=>[...times].sort((a,b)=>a-b)[Math.ceil(times.length*p)-1];
async function* run(kind,round) {
  const app=await f.instance(kind==="former"?"blood":kind,kind+"-"+round);
  await app.scope(ids);
  const tokenFile=join(app.dir,"token");
  writeFileSync(tokenFile,f.credentials.openclaw.token,{mode:0o600});
  const keyFile=join(app.dir,"local.key");
  writeFileSync(keyFile,key,{mode:0o600});
  writeFileSync(join(app.dir,"preload.json"),JSON.stringify({provider:"typesafe",key_file:keyFile,base_url:url,model:"jev-1.0.0",progressive:true,compact:true,shortlist:true,portuguese:true}),{mode:0o600});
  await writeTerms(app.dir,new Map([[target.hash,{terms,model:"fixture",at:0}]]));
  const options={gatewayUrl:app.url(),tokenFile,hint:true,hintSource:"gateway",preload:true};
  const hooks={},logs=[];
  let search;
  const times=[];
  if(kind==="former")process.env.COMB_BINARY=previous;
  try {await app.start(flags);} finally {if(kind==="former")process.env.COMB_BINARY=binary;}
  try {
    options.gatewayUrl=app.url();
    plugin.register({config:{},pluginConfig:options,logger:{info:line=>logs.push(line)},
      on:(name,fn)=>{hooks[name]=fn;}, registerTool:factory=>{
        search=factory({agentId:"worker",sessionId:"s",runId:"r"}).find(t=>t.name==="vault_search");
      }});
    yield "ready";
    for(let i=0;i<steps;i++){
      const lang=i%3, query=terms[lang];
      const ctx={agentId:"worker",sessionId:"found-"+kind+"-"+round+"-"+i,runId:"r-"+i,trigger:"user"};
      const start=clock();
      const reply=await search.execute("check-"+i,{query,limit:8});
      const search_ns=now(start);
      const candidates=reply.details?.candidates;
      assert.equal(candidates?.[0]?.name,"issue-triage",kind+" search "+languages[lang]);
      const first=calls.length;
      const t=clock();
      outstanding={kind,t};
      const response=await hooks.before_prompt_build({prompt:query,currentUserMessage:query,messages:[]},ctx);
      const delivery_ns=now(t);
      outstanding=null;
      assert(response?.prependContext?.includes(issue.body),kind+" "+lang+" "+logs.slice(-2).join(" "));
      assert.equal(calls.length-first,1);
      const last=calls[first];
      assert(last.items.includes(target.name));
      const {fixture_ns,bytes,start:to_provider_ns}=last;
      const signature=hash(JSON.stringify([candidates,response.prependContext,last.sha,last.items]));
      times.push({i,language:languages[lang],search_ns,delivery_ns,to_provider_ns,fixture_ns,bytes,offered:last.items.length,signature});
      if(round===0&&i<3)probes.push({kind,i,candidates,skill:target.name,provider:last.sha,items:last.items,body:hash(response.prependContext)});
      yield i;
    }
  } finally {await app.stop();}
  const receipt=app.db(db=>{
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    const rows=db.prepare("SELECT skill_id,skill_revision,activation_source FROM skill_activation WHERE delivered=1 AND activation_source='preload' ORDER BY rowid").all();
    assert.equal(rows.length,steps);
    assert(rows.every(e=>e.skill_id===target.name&&e.skill_revision));
    return hash(JSON.stringify(rows));
  });
  const hot=times.slice(warm);
  const usage=app.stderr.match(/COMB_TEST_RUSAGE (\{[^\n]+})/);
  if(process.env.COMB_ACCOUNT)assert(usage);
  reports.push({kind,round,times,receipt,footprint:usage?JSON.parse(usage[1]):null});
  console.log(kind,round,"search/delivery/provider start p50 and p95 (us)",["search_ns","delivery_ns","to_provider_ns"].map(k=>[.5,.95].map(p=>Math.round(pct(hot.map(row=>row[k]),p)/1000))));
}
const warm=6,count=24,steps=warm+count;
try{
  for (let round=0;round<rounds;round++){
    const pair=(reference?["node"]:[previous?"former":"node","blood"]).map(k=>run(k,round));
    const ordered=i=>(i+round)%2?[...pair].reverse():pair;
    try {
      for(const gen of ordered(0))assert.equal((await gen.next()).value,"ready");
      for(let i=0;i<steps;i++) {
        if(refresh&&i===warm)await new Promise(resolve=>setTimeout(resolve,1100));
        for(const gen of ordered(i))assert.equal((await gen.next()).value,i);
      }
      for(const gen of ordered(0))assert((await gen.next()).done);
    } finally {await Promise.all(pair.map(gen=>gen.return()));}
  }
} finally {
  if(process.env.COMB_EVIDENCE) {
    mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
    writeFileSync(join(process.env.COMB_EVIDENCE,"discovery.json"), JSON.stringify({
      plugin:hash(source),node:process.version,native:hash(readFileSync(process.env.COMB_BINARY??"out/comb-gateway")),
      previous:previous?hash(readFileSync(previous)):undefined,refreshAt:refresh?warm:null,warm,count,rounds,skills:ids.length,probes,reports
    },null,2)+"\n");
  }
  provider.closeAllConnections();
  provider.close();
}
if(!reference)for(let i=0;i<reports.length;i+=2){
  const [a,b]=reports.slice(i,i+2);
  assert.equal(a.receipt,b.receipt);
  assert.deepEqual(a.times.map(x=>x.signature),b.times.map(x=>x.signature));
}
