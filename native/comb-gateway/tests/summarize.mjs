import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";

const folder=process.argv[2];
const rounds=Number(process.argv[3]);
assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=20);
const read=name=>JSON.parse(readFileSync(join(folder,name+".json"),"utf8"));
const identity=read("identity");
const results=[];
const pct=(xs,p)=>[...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*p)-1];
const median=xs=>{
  const sorted=[...xs].sort((a,b)=>a-b);
  return (sorted[(xs.length-1)>>1]+sorted[xs.length>>1])/2;
};
const round=x=>Number(x.toFixed(4));
function pairs(data) {
  assert.equal(data.rounds,rounds);
  assert.equal(data.native??data.binary,identity.bloodGateway);
  assert.equal(data.node,identity.node);
  if(data.plugin)assert.equal(data.plugin,identity.openClaw);
  const rows=data.output??data.reports??data.rows;
  assert.equal(rows.length,2*rounds);
  const pair=Array.from({length:rounds},()=>new Map());
  for(const row of rows) {
    const n=row.round??row.pair;
    assert(pair[n]&&!pair[n].has(row.kind));
    assert(row.footprint.peak_kib>0);
    pair[n].set(row.kind,row);
  }
  return pair.map(byKind=>{
    const a=byKind.get("node"),b=byKind.get("blood");
    assert(a&&b);
    const proof=a.receipt??a.proof;
    assert.match(proof,/^[0-9a-f]{64}$/);
    assert.equal(b.receipt??b.proof,proof);
    if(a.times)assert.deepEqual(a.times.map(x=>x.signature),b.times.map(x=>x.signature));
    return [a,b];
  });
}
function measure(group,metric,pair,select,scale=1e6,unit="ms") {
  const values=pair.map(xs=>xs.map(row=>select(row).map(x=>{
    assert(x>0 && Number.isFinite(x),metric);
    return x/scale;
  })));
  const n=values[0][0].length;
  assert(n>0&&values.flat().every(xs=>xs.length===n));
  const stats=i=>{
    const all=values.flatMap(xs=>xs[i]);
    return {p50:round(median(all)),p95:round(pct(all,.95))};
  };
  const deltas=values.map(([a,b])=>100*(1-median(b)/median(a)));
  let state=0x5ca1ab1e;
  const sample=()=>{
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return deltas[Math.floor((state/2**32)*rounds)];
  };
  const bootstrap=Array.from({length:4096},()=>median(Array.from({length:rounds},sample)));
  const result={group,metric,unit,n:n*rounds,node:stats(0),blood:stats(1),improved:deltas.filter(x=>x>0).length,
    pairedMedianReduction:round(median(deltas)),pairedInterval95:rounds>=10?[.025,.975].map(p=>round(pct(bootstrap,p))):null};
  results.push(result);
  console.log([group,metric,unit,result.n,result.node.p50,result.blood.p50,result.node.p95,result.blood.p95,
    result.pairedMedianReduction,...(result.pairedInterval95??["-","-"]),result.improved].join("\t"));
}
function resources(group,pair) {
  measure(group,"peak-rss",pair,r=>[r.footprint.peak_kib],1024,"MiB");
  measure(group,"process-cpu",pair,r=>[r.footprint.user_s+r.footprint.system_s],.001);
}
console.log("scenario\tmetric\tunit\tn\tnode50\tblood50\tnode95\tblood95\tmedian-reduction-pct\tlo\thi\tpairs-won");
for(const k of [0,8,32]){
  const group="load-"+k;
  const data=read(group+"/consumer-"+k);
  const p=pairs(data);
  assert.equal(data.assets,k);
  assert.equal(data.skills,227);
  for(const row of p.flat()){
    assert.equal(row.hot_ns.length,data.count);
    assert.equal(row.loads,data.warm+data.count+2);
    assert.equal(row.denials,2);
  }
  measure(group,"startup",p,r=>[r.startup_ns]);
  measure(group,"first-load",p,r=>[r.cold_ns]);
  measure(group,"warm-load",p,r=>r.hot_ns);
  resources(group,p);
}
const data=read("discovery/discovery");
const p=pairs(data);
assert.equal(data.skills,227);
for(const row of p.flat())assert.equal(row.times.length,data.warm+data.count);
for(const key of ["search_ns","delivery_ns","to_provider_ns"]){
  measure("discovery",key.slice(0,-3),p,r=>r.times.slice(data.warm).map(t=>t[key]));
}
resources("discovery",p);
for(const k of [227,1024,2000]){
  const group="vault-"+k;
  const data=read(group+"/pressure-"+k);
  assert.equal(data.n,k);
  assert.equal(data.previous,null);
  const p=pairs(data);
  for(const key of ["search","filter","load","hint"]){
    for(const row of p.flat())assert.equal(row.phases[key].length,key==="hint"?5:12);
    measure(group,key,p,r=>r.phases[key]);
  }
  resources(group,p);
}
writeFileSync(join(folder,"summary.json"),JSON.stringify({identity,rounds,results},null,2)+"\n");
