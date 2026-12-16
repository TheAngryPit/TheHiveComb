import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { loadLibrary, loadSuite, percentile } from './lib.mjs';
import { buildPreloadRequest, decidePreload } from '../../dist/src/gateway/preload.js';

const { pipeline } = createRequire(import.meta.url)('@huggingface/transformers');
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const lines = file => read(file).trim().split('\n').map(line => JSON.parse(line));
const {dir, tasks} = loadSuite('all');
const {vault, skills} = await loadLibrary(dir);
const allowed = new Set(skills.map(s => s.name));
const dev = tasks.filter(t => t.split === 'dev');
const test = tasks.filter(t => t.split === 'test');
assert.equal(dev.length,41);
assert.equal(test.length,81);
assert.equal(allowed.size,80);
const prior = lines('runs/v4.dev.jsonl');
const responses = lines('runs/v4.test.repeat-20261215.responses.jsonl');
const reference = new Map(responses.map(({id,a,b,fit,ms}) => [id, {
  ms, skill: decidePreload({pick_a:{probabilities:a},pick_b:{probabilities:b},any_fits:{probabilityTrue:fit}},allowed).skill
}]));
assert.equal(reference.size,81);
const start = performance.now();
const encoder = await pipeline('feature-extraction','Xenova/bge-small-en-v1.5',{dtype:'q8',local_files_only:true,session_options:{intraOpNumThreads:2}});
const encode = async text => (await encoder(text,{pooling:'cls',normalize:true})).data;
const dot = (a,b) => a.reduce((sum,n,i)=>sum+n*b[i],0);
const descriptions = [];
for (const s of vault.all()) descriptions.push([s.name,await encode(s.name.replaceAll('-',' ')+' '+s.description.split(/\bNot for\b/i)[0])]);
const startupMs = performance.now()-start;
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE decisions (digest TEXT PRIMARY KEY, skill TEXT, vector BLOB)');
const insert = db.prepare('INSERT INTO decisions VALUES (?,?,?)');
const lookup = db.prepare('SELECT skill FROM decisions WHERE digest=?');
const scan = db.prepare('SELECT skill, vector FROM decisions');
const digest = prompt => createHash('sha256').update(JSON.stringify(['public-v2','jev-1.14.0',buildPreloadRequest(prompt,skills)])).digest('hex');
async function features(prompt) {
  const vector = await encode('Represent this sentence for searching relevant passages: '+prompt);
  const ranked = descriptions.map(([name,v])=>[name,dot(vector,v)]).sort((a,b)=>b[1]-a[1]);
  const history = scan.all().map(r=>[r.skill,dot(vector,new Float32Array(r.vector.buffer.slice(r.vector.byteOffset,r.vector.byteOffset+r.vector.byteLength)))]).sort((a,b)=>b[1]-a[1]);
  const nearest = history[0];
  const combined = ranked.map(([name,value])=>[name,value+.5*Math.max(0,(history.find(h=>h[0]===name)?.[1]??0)-.6)]).sort((a,b)=>b[1]-a[1]);
  return {vector, nearest, ranked, combined, skill:ranked[0][0], x:[1,(ranked[0][1]-.65)*10,(ranked[0][1]-ranked[1][1])*20]};
}
const train = [];
for (const t of dev) {
  const f = await features(t.prompt);
  train.push({x:f.x,y:Number(f.skill===t.target)});
  insert.run(digest(t.prompt),prior.find(p=>p.id===t.id).chosen,f.vector);
}
const weights = [0,0,0];
const score = x => 1/(1+Math.exp(-dot(x,weights)));
for(let step=0;step<500;step++){
  const errors = train.map(({x,y})=>y-score(x));
  for(let i=0;i<3;i++) weights[i]+=.1*errors.reduce((sum,e,j)=>sum+e*train[j].x[i],0)/train.length;
}
const results = [];
for(const t of test){
  const before = performance.now();
  const key = digest(t.prompt);
  assert.equal(lookup.get(key),undefined);
  const f = await features(t.prompt);
  const local = score(f.x)>=.95;
  const ms = performance.now()-before;
  const ref = reference.get(t.id);
  assert.equal(ref.skill,t.target);
  results.push({...f,key,local,ms,target:t.target,total:ms+(local?0:ref.ms)});
}
for(const [i,t] of test.entries()) insert.run(results[i].key,reference.get(t.id).skill,results[i].vector);
const repeat = test.map(t=>{
  const before = performance.now();
  assert.equal(lookup.get(digest(t.prompt)).skill,t.target);
  return performance.now()-before;
});
assert.equal(lookup.get(digest(test[0].prompt+'?')),undefined);
const controls = [];
const variants = [];
for (const {id,prompt} of JSON.parse(read('reformulations.json'))) {
  const target = test.find(t=>t.id===id).target;
  assert.equal(lookup.get(digest(prompt)),undefined);
  const f = await features(prompt);
  variants.push({...f,target});
  controls.push({...await features('Explain what this phrase means without performing the work: "'+prompt+'"'),target:null});
}
assert.equal(variants.length,60);
assert.ok(variants.every(r=>r.target && allowed.has(r.target)));
const times = a => ({median:percentile(a,.5),p95:percentile(a,.95)});
function report(rows){
  const trial = fn => {
    const accepted = rows.filter(fn);
    return [accepted.length,accepted.filter(r=>r.nearest[0]!==r.target).length];
  };
  const selected = rows.filter(r=>r.combined[0][1]>.75 && r.combined[0][1]-r.combined[1][1]>.05);
  const hits = k=>rows.filter(r=>r.target && r.combined.slice(0,k).some(([name])=>name===r.target)).length;
  return {n:rows.length,combinedTop1:hits(1),combinedTop5:hits(5),combinedTop20:hits(20),accepted:selected.length,wrong:selected.filter(r=>r.combined[0][0]!==r.target).length,descriptionTop5:rows.filter(r=>r.ranked.slice(0,5).some(([name])=>name===r.target)).length,descriptionRight:rows.filter(r=>r.skill===r.target).length,historyAllAndWrong:trial(()=>true),historyAgreementAndWrong:trial(r=>r.nearest[0]===r.skill && r.nearest[1]>=.8)};
}
console.log(JSON.stringify({startupMs,novel:report(results),localAccepted:results.filter(r=>r.local).length,localWrong:results.filter(r=>r.local && r.skill!==r.target).length,localMs:times(results.map(r=>r.ms)),estimatedHybridMs:times(results.map(r=>r.total)),exactMs:times(repeat),reformulations:report(variants),syntheticControls:report(controls)},null,2));
db.close();
