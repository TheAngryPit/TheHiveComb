import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {rmSync} from 'node:fs';
import {join} from 'node:path';
import {createFixture,rpc} from './fixture.mjs';
using f=createFixture();
f.add('initial','First','Original');
const app=await f.instance('blood');
await app.start();
try {
  const list=async()=> (await app.request(rpc('theangryskills/library',{projection:'names'}))).json.result.names;
  assert.deepEqual(await list(),['initial']);
  await wait(60);
  const start=performance.now();
  async function change(act,expected){
    act();
    let observed;
    do {
      await wait(20);
      observed=await list();
      if(JSON.stringify(observed)===JSON.stringify(expected))break;
    } while(performance.now()-start<790);
    assert.deepEqual(observed,expected);
    assert(performance.now()-start<900);
  }
  await change(()=>f.add('second','First','Replaced','','initial'),['second']);
  await change(()=>f.add('third','New','Created'),['second','third']);
  await change(()=>rmSync(join(f.vault,'initial'),{recursive:true}),['third']);
  console.log('edit, add, delete detected at',Math.round(performance.now()-start),'ms');
}finally{await app.stop()}
