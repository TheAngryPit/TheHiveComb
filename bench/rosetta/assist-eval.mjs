import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {compileMap} from '../../integrations/openclaw/hint.js';
import {train} from './tiny.mjs';
const read=p=>JSON.parse(readFileSync(p));
const catalog=read('bench/rosetta/panel/skills.json');
const descriptions=new Map(catalog.map(([id,d])=>[id,d]));
const groups=['astra','sol'].flatMap(x=>read('bench/rosetta/'+x+'.json'));
const raw=readFileSync(process.argv[2]);
assert.equal(createHash('sha256').update(raw).digest('hex'),process.argv[3]);
const cases=JSON.parse(raw);
assert.equal(cases.length,100);
assert.equal(new Set(cases.map(c=>c[1])).size,100);
assert(cases.every(([lang,q,id])=>lang && q && q.length<=256 && descriptions.has(id)));
process.env.COMB_BASE=resolve('.');
process.env.COMB_BINARY=resolve('native/comb-gateway/out/comb-gateway');
const {createFixture,tool}=await import('../../native/comb-gateway/tests/fixture.mjs');
const learner=train([...descriptions],groups);
const map=compileMap(groups);
using f=createFixture();
for(const row of catalog) f.add(...row.slice(0,3));
const app=await f.instance('blood','assist');
const results=[],inputs=[];
const search=async query=>{
 const res=await app.request(tool('search',{query,limit:20}));
 const data=res.json.result?.structuredContent;
 assert.equal(data?.status,"ok");
 assert.notEqual(data.scan_complete,false);
 assert.equal(data.total_skills,227);
 return data.candidates;
};
await app.start({THEHIVECOMB_ROSETTA:'1',THEHIVECOMB_ROSETTA_FAST:'1',THEHIVECOMB_ROSETTA_SELECTIVE:'1'});
try{
 for (const [language,q,y] of cases){
  const base=(await search(q)).map(o=>o.name);
  const hits=await search(map.expand(q));
  const adaptive=map.rank(q,hits).map(o=>o.name);
  assert.deepEqual(adaptive.slice().sort(),hits.map(o=>o.name).sort());
  const start=performance.now();
  const tiny=learner.rank(q);
  const ms=performance.now()-start;
  const restricted=tiny.filter(id=>adaptive.includes(id));
  const arms={base,adaptive,restricted,tiny};
  const ranks=Object.fromEntries(Object.entries(arms).map(([k,a])=>[k,a.indexOf(y)+1]));
  inputs.push({q,base:base.slice(0,20).map(id=>descriptions.get(id)),assisted:adaptive.slice(0,20).map(id=>descriptions.get(id))});
  results.push({language,ranks,ms});
 }
}finally{await app.stop()}
for(const k of Object.keys(results[0].ranks))console.log(k,[1,3,20].map(n=>results.filter(r=>r.ranks[k]>0&&r.ranks[k]<=n).length));
console.log('bytes',learner.bytes,'mean ms',results.reduce((a,b)=>a+b.ms,0)/results.length);
for(const [name,data] of Object.entries({inputs,results,groups}))writeFileSync(resolve(process.argv[4],name+'.json'),JSON.stringify(data),{mode:0o600});
