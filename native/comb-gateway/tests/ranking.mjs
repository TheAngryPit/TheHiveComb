import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {base,createFixture,snapshotBinary,rpc,tool,modern} from './fixture.mjs';
const {UsageStore}=await import(pathToFileURL(join(base,'dist/src/gateway/usage.js')));
const binary=resolve(process.env.COMB_BINARY??'out/comb-gateway');
const digest=x=>createHash('sha256').update(x).digest('hex');
const rounds=Number(process.env.COMB_ROUNDS??5);assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=20);
using f=createFixture();
const names=Array.from({length:30},(_,i)=>i===0?'arvore-review':i===1?'uber-review':`review-${String(i).padStart(2,'0')}`);
const description='Review synthetic accounting records and reports. Revisão de faturas e Überprüfung.';
for(const name of names)f.add(name,description,`Synthetic review procedure ${name}.`);
const sourceHash=digest(readFileSync(binary));const pinned=snapshotBinary(binary,join(f.home,'gateway-binary'));assert.equal(digest(readFileSync(binary)),sourceHash);assert.equal(digest(readFileSync(pinned)),sourceHash);
const previous=process.env.COMB_BINARY;process.env.COMB_BINARY=pinned;
const apps=[await f.instance('node','reference'),await f.instance('blood','candidate')];
const now=Date.now(),day=86400000;
const events=Array.from({length:process.argv.includes('--large')?14000:7200},(_,i)=>({offset:(i%75+1)*day-Math.floor(i/75)*1000,host:i%2?'codex':'claude',folder:i%5<2?names[(Math.floor(i/5)*7+i%5)%(names.length-2)]:`historic-${String((Math.floor(i/5)*3+(i%5-2))%2300).padStart(4,'0')}`,op:i%5===0?'load':'read_resource',agent:`agent-${i%31}`}));
for(let i=0;i<20;i++)events.push({offset:2*day,host:'codex',folder:names[28+i%2],op:'read_resource',agent:'tie'});
const inputHash=digest(JSON.stringify({names,description,events,now}));
for(const app of apps){
 const store=await UsageStore.openWritable(app.dir);store.close();
 const db=new DatabaseSync(join(app.dir,'usage.sqlite'));
 assert.equal(db.prepare('pragma user_version').get().user_version,8);
 const ins=db.prepare('insert into skill_use(at,host,folder,hash,op,harness,agent) values(?,?,?,?,?,?,?)');
 db.exec('BEGIN');for(const e of events)ins.run(now-e.offset,e.host,e.folder,'synthetic',e.op,f.credentials[e.host].id,e.agent);db.exec('COMMIT');
 assert.equal(db.prepare('select count(*) n from skill_use').get().n,events.length);db.close();
}
const oracle=await UsageStore.openWritable(apps[0].dir);
const expected={};const wide=await oracle.skillScores({nowMs:now});
for(const host of ['codex','claude','hermes']){const own=await oracle.skillScores({nowMs:now,harness:f.credentials[host].id});const scores=own.size?own:wide;expected[host]=[...scores].sort(([a,x],[b,y])=>y-x||a.localeCompare(b)).map(([folder])=>folder).filter(folder=>names.includes(folder));assert(expected[host].length>=3)}
assert.equal(expected.codex.includes('review-28'),true);assert.equal(expected.codex.includes('review-29'),true);
const ties=await oracle.skillScores({nowMs:now,harness:f.credentials.codex.id});assert.equal(ties.get('review-28'),ties.get('review-29'));
oracle.close();
const rows=[];const failures=[];const top={};
const reqs={initialize:rpc('initialize',{protocolVersion:'2025-06-18'}),list:modern('skills/list'),search:tool('search',{query:'review',limit:30})};
async function timed(app,method,host){const start=process.hrtime.bigint();const result=await app.request(reqs[method],{host});const ns=Number(process.hrtime.bigint()-start);assert.equal(result.code,200);return {ns,result:result.json};}
function comparable(x){return JSON.parse(JSON.stringify(x));}
async function run(host,round){
 const measured=[{},{}];
 for(const i of round%2?[1,0]:[0,1]){
  const app=apps[i];for(const phase of ['initialize','list','search'])measured[i][phase]=await timed(app,phase,host);
  for(const phase of ['list','search'])measured[i]['warm_'+phase]=await timed(app,phase,host);
 }
 for(const phase of ['list','warm_list'])for(const m of measured){const listing=m[phase].result.result?.skills;assert(Array.isArray(listing)&&listing.length>=3,JSON.stringify(m[phase].result));assert.deepStrictEqual(listing.slice(0,3).map(x=>x.frontmatter.name),expected[host].slice(0,3))}
 for(const phase of ['search','warm_search'])for(const m of measured){const content=m[phase].result.result?.structuredContent;assert.equal(content?.status,'ok');assert.equal(content.candidates.length,20);assert(content.candidates.every(x=>typeof x.score==='number'&&x.score>0))}
 top[host]={list:measured[0].list.result.result.skills.slice(0,3).map(x=>x.frontmatter.name),search:measured[0].search.result.result.structuredContent.candidates.slice(0,3).map(x=>({name:x.name,score:x.score}))};
 for(const phase of Object.keys(measured[0])){
  try{assert.deepStrictEqual(comparable(measured[0][phase].result),comparable(measured[1][phase].result));}catch{failures.push({host,round,phase,reference:measured[0][phase].result,candidate:measured[1][phase].result});}
  rows.push({host,round,phase,node_ns:measured[0][phase].ns,blood_ns:measured[1][phase].ns});
 }
}
try{for(const a of apps)await a.start();for(let i=0;i<rounds;i++){if(i>0){for(const a of apps)await a.stop();for(const a of apps)await a.start()}for(const host of ['codex','claude','hermes'])await run(host,i)}}finally{await Promise.all(apps.map(a=>a.stop()));if(previous===undefined)delete process.env.COMB_BINARY;else process.env.COMB_BINARY=previous}
const median=a=>{a=[...a].sort((x,y)=>x-y);return a[Math.floor(a.length/2)]};
const summaries={};for(const host of ['codex','claude','hermes'])for(const phase of ['initialize','list','search','warm_list','warm_search']){const a=rows.filter(r=>r.host===host&&r.phase===phase);summaries[`${host}/${phase}`]={node_median_ns:median(a.map(x=>x.node_ns)),blood_median_ns:median(a.map(x=>x.blood_ns))}}
const report={schema:1,baseline:'08520810667e0bec15230676347dae2e3919444e',candidate_sha256:sourceHash,input_sha256:inputHash,event_count:events.length,historic_names:new Set(events.filter(e=>e.folder.startsWith('historic-')).map(e=>e.folder)).size,rounds,now_ms:now,top,rows,summaries,failures};
if(process.env.COMB_EVIDENCE){const dir=resolve(process.env.COMB_EVIDENCE);mkdirSync(dir,{recursive:true,mode:0o700});writeFileSync(join(dir,'ranking.json'),JSON.stringify(report,null,2),{mode:0o600});}
console.log(JSON.stringify({candidate_sha256:sourceHash,input_sha256:inputHash,event_count:events.length,historic_names:report.historic_names,rounds,top,summaries,failures:failures.map(({host,round,phase})=>({host,round,phase}))}));
if(failures.length)process.exitCode=1;
