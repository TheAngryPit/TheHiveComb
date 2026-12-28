import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {createFixture,rpc,modern} from './fixture.mjs';

using f=createFixture();
f.add('same','Shared','First','', 'left');
f.add('same','Shared','Other','', 'right');
const app=await f.instance('blood');
await app.start();
try {
  let id=0;
  async function read(host='openclaw',modernMode=false){
    const msg=(modernMode?modern:rpc)('theangryskills/library');
    msg.id=++id;
    const {json,code}=await app.request(msg,{host});
    assert.equal(code,200);
    assert.equal(json.id,id);
    assert.equal(json.result.openclaw_selection_only,host==='openclaw'?true:undefined);
    assert.equal(json.result.resultType,modernMode?'complete':undefined);
    return json.result;
  }
  const original=await read();
  assert.equal(original.skills.length,2);
  assert.equal((await read('claude',true)).revision,original.revision);
  await app.scope(['left','right']);
  assert.equal((await read()).scope,'selected');
  await app.scope(['left']);
  const a=await read();
  assert.deepEqual(a.skills.map(s=>s.folder),['left']);
  await app.scope(['right']);
  assert.deepEqual((await read()).skills.map(s=>s.folder),['right']);
  await app.scope(['left']);
  assert.deepEqual(await read(),a);
  f.add('same','Shared','Later','', 'left');
  await wait(1050);
  const b=await read();
  assert.notEqual(a.revision,b.revision);
  assert.equal(b.skills[0].excerpt,'Later');
  await app.scope([]);
  assert.deepEqual((await read()).skills,[]);
  await app.revoke('openclaw');
  assert.equal((await app.request(rpc('theangryskills/library'))).code,401);
  console.log('full catalog isolation, refresh, host, protocol and revocation passed');
}finally{await app.stop()}
