import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {createFixture, rpc,view} from './fixture.mjs';
const size=Number(process.argv[2]||311);
const names=Array.from({length:size},(_,i)=>'item-'+String(i).padStart(5,'0'));
using f=createFixture();
const add=(name,folder=name)=>f.add(name,'Local audit for project '+folder+' – alteração, Prüfung.','Only inspect the authorized ledger. '+folder,'',folder);
names.forEach(n=>add(n));
const app=await f.instance('blood');
await app.start({THEHIVECOMB_VISIBILITY_BITMAP:process.argv[3]==='bitmap'?'1':'0'});
const rows=[];
const subset={only:names.slice(0,Math.floor(size*.8)),except:names.filter((_,i)=>i%3===0)};
async function call(kind,filter={},target=names){
 const params={_meta:{[view]:filter}};
 if(kind!=='full')params.projection='names';
 let bytes;
 const t=performance.now();
 const response=await app.request(rpc('theangryskills/library',params),{inspectText:x=>{bytes=Buffer.byteLength(x)}});
 const ms=performance.now()-t;
 const r=response.json?.result;
 assert.equal(response.code,200);
 const got=r?.names??r?.skills?.map(s=>s.name);
 assert.ok(got,JSON.stringify(response.json).slice(0,250));
 assert.deepEqual([...got].sort(),target.slice().sort());
 rows.push({kind,ms,bytes,returned:got.length,compact:!!r.names});
}
try{
 await call('cold');
 const expected=subset.only.filter(n=>!subset.except.includes(n));
 for(let i=0;i<18;i++){
  await call('warm');
  await call('filtered',subset,expected);
  const small=names.slice(0,16);
  await call('narrow',{only:small},small);
  await call('full');
 }
 for(let i=0;i<5;i++){
  const name='changed-'+i;
  add(name,names[0]);
  await sleep(1010);
  await call('edited',{},[name,...names.slice(1)]);
  await sleep(1010);
  await call('unchanged',{},[name,...names.slice(1)]);
 }
 console.log(JSON.stringify({size,rows}));
}finally{await app.stop()}
