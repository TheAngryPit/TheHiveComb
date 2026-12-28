import assert from 'node:assert/strict';
import {createFixture,rpc} from './fixture.mjs';
const size=Number(process.argv[2]||311), lines=Number(process.argv[3]||0);
const bins=process.argv.slice(4);assert.equal(bins.length,2);
using f=createFixture();
for(let i=0;i<size;i++){const n='item-'+String(i).padStart(5,'0');f.add(n,'Local audit for '+n+' — alteração','Inspect locally. '+n+'\nCheck and verify.'.repeat(lines));}
const results=[];
for(let pair=0;pair<12;pair++){
 let reference;
 for(const k of (pair%2?[1,0]:[0,1])){
  process.env.COMB_BINARY=bins[k];const app=await f.instance('blood','g'+pair+'-'+k);
  try{await app.start();let raw;const begin=performance.now();const r=await app.request(rpc('theangryskills/library',{projection:'names'}),{inspectText:t=>raw=t});const elapsed=performance.now()-begin;assert.equal(r.code,200);assert.equal(r.json.result.names.length,size);reference??=raw;assert.equal(raw,reference);results.push({pair,k,elapsed,bytes:raw.length});}finally{await app.stop()}
 }
}
console.log(JSON.stringify({size,lines,results}));
