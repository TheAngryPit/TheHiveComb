import {resolve} from 'node:path';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import plugin from '../../integrations/openclaw/index.js';
const dir=resolve(process.argv[2]), read=file=>JSON.parse(readFileSync(file));
const input=read(dir+'/inputs.json'), cases=read(process.argv[3]);
assert.equal(cases.length,100);
assert.deepEqual(input.map(x=>x.q),cases.map(x=>x[1]));
process.env.COMB_BASE=resolve('.');
process.env.COMB_BINARY=resolve('native/comb-gateway/out/comb-gateway');
process.env.THEHIVECOMB_SEARCH_MAP=dir+'/groups.json';
const {createFixture}=await import('../../native/comb-gateway/tests/fixture.mjs');
using f=createFixture();
for(const row of read('bench/rosetta/panel/skills.json')) f.add(...row.slice(0,3));
const app=await f.instance('blood','plugin');
const tokenFile=resolve(f.home,'token');
writeFileSync(tokenFile,f.credentials.openclaw.token,{mode:0o600});
await app.start({THEHIVECOMB_ROSETTA:'1',THEHIVECOMB_ROSETTA_FAST:'1',THEHIVECOMB_ROSETTA_SELECTIVE:'1'});
try {
 process.env.THEHIVECOMB_ADAPTIVE_SEARCH="1";
 process.env.THEHIVECOMB_DUAL_SEARCH="1";
 let search;
 plugin.register({pluginConfig:{gatewayUrl:app.url(),tokenFile,hint:false},registerTool(factory){search=factory({}).find(t=>t.name==='vault_search')},on(){}});
 for (const model of process.argv.slice(4)){
  const queries=model==='raw'?input.map(x=>x.q):readFileSync(dir+'/'+model+'-query.jsonl','utf8').trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(queries.length,100);
  const rawLists=model==='raw'?null:read(dir+'/raw-lists.json');
  const ranks=[], lists=[];
  for(const [i,query] of queries.entries()){
   const row={};
   for(const mode of ['base','assisted']){
    process.env.THEHIVECOMB_ADAPTIVE_SEARCH=mode==='base'?'0':'1';
    assert.equal(typeof query,'string'); assert(query.trim(),'Missing rewrite at '+i);
    const answer=(await search.execute('q'+i,{query,limit:20})).details;
    assert.equal(answer.status,'ok');
    assert.notEqual(answer.scan_complete,false);
    assert.equal(answer.total_skills,227);
    if(model==='raw')assert.deepEqual(answer.candidates.map(x=>x.description),input[i][mode]);
    if(mode==="assisted")lists.push(answer.candidates.map(x=>[x.name,x.description]));
    row[mode]=answer.candidates.findIndex(x=>x.name===cases[i][2])+1;
   }
   if(model!=="raw"){
    const q=input[i].q;
    const merged=(await search.execute('fusion'+i,{query:q,englishQuery:query,limit:20})).details;
    assert.equal(merged.status,'ok');
    assert.notEqual(merged.scan_complete,false);
    const original=rawLists[i], rewritten=lists[i];
    const expected=new Map();
    for(let n=0;n<Math.max(original.length,rewritten.length);n++){
     for(const a of [original,rewritten])if(a[n])expected.set(...a[n]);
    }
    assert.deepEqual(merged.candidates.map(c=>[c.name,c.description]),[...expected]);
   }
   ranks.push(row);
  }
  writeFileSync(dir+'/'+model+'-lists.json',JSON.stringify(lists));
  writeFileSync(dir+'/'+model+'-ranks.json',JSON.stringify(ranks));
  for(const k of ['base','assisted'])console.log(model,k,[1,3,10,20].map(n=>ranks.filter(x=>x[k]&&x[k]<=n).length));
 }
}finally{await app.stop()}
