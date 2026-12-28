import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { createFixture, populate, modern, rpc } from './fixture.mjs';
import { seedLargeHistory } from './large-history.mjs';

using fixture = createFixture();
populate(fixture);
fixture.add('zulu','A valid catalog entry.','Apply the fixture.');
const app = await fixture.instance('blood');
const {db, now} = await seedLargeHistory(app);
db.exec('PRAGMA busy_timeout=3000; CREATE TABLE test_rank_fence (n INTEGER); INSERT INTO test_rank_fence VALUES (0)');
const list=modern('skills/list');
const init=rpc('initialize',{protocolVersion:'2025-06-18'});
const selected=body=>body.result.skills.map(s=>s.frontmatter.name);
function pending(host='openclaw', request=list) {
  const controller=new AbortController();
  const deadline=AbortSignal.timeout(90000);
  const task={done:false};
  task.abort=()=>controller.abort();
  task.result=fetch(app.url(),{
    method:'POST',
    headers:{authorization:'Bearer '+fixture.credentials[host].token,'content-type':'application/json'},
    body:JSON.stringify(request),
    signal:AbortSignal.any([controller.signal,deadline])
  }).then(async response=>({code:response.status,json:await response.json()}))
    .catch(error=>{if(!controller.signal.aborted)throw error; return null;})
    .finally(()=>{task.done=true;});
  // Observe any early rejection while the caller is arranging the concurrent write.
  task.result.catch(()=>{});
  return task;
}
async function checkPing(label) {
  const start=performance.now();
  const ping=await app.request(rpc('ping'));
  const elapsed=performance.now()-start;
  assert.equal(ping.code,200);
  assert(!ping.json.error);
  console.log(label,'ping ms',elapsed.toFixed(2));
  assert(elapsed<250,'ranking blocked ping');
}
function markSnapshot() {
  db.exec('PRAGMA busy_timeout=0');
  try {
    db.exec('UPDATE test_rank_fence SET n=n+1');
    const frame=db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
    if (frame.busy===0 && frame.checkpointed>=0 && frame.log>frame.checkpointed) return frame;
  } catch (error) {
    if ((error.errcode & 255)!==5 && (error.errcode & 255)!==6) throw error;
  } finally {db.exec('PRAGMA busy_timeout=3000');}
}
async function running(job) {
  const deadline=performance.now()+90000;
  let transient=0;
  while (performance.now()<deadline) {
    assert(!job.done,'the probe must overlap ranking');
    const first=markSnapshot();
    if (first) {
      // A short foreground read can also pin the WAL. Require the same reader
      // to survive a complete turn through the HTTP loop and another commit.
      const ping=await app.request(rpc('ping'));
      assert.equal(ping.code,200);
      assert(!ping.json.error);
      const second=markSnapshot();
      if (second && second.checkpointed===first.checkpointed && second.log>first.log) {
        console.log('read transaction persisted across ping, transient readers',transient);
        assert(!job.done,'ranking ended before the second observation');
        return;
      }
      transient++;
    }
    await pause(5);
  }
  assert.fail('ranking snapshot was not observed');
}
async function verifySharedWork() {
  await app.start();
  try {
    const dropped=pending();
    const retained=pending();
    await running(retained);
    dropped.abort();
    assert.equal(await dropped.result,null);
    await checkPing('remaining client');
    assert.equal((await app.request(rpc('skills/list'))).json.error?.code,-32601);
    assert.equal((await app.request(modern('initialize'))).code,404);
    await app.scope(['factura']);
    assert(!retained.done,'scope must change before reply');
    const reply=await retained.result;
    assert.equal(reply.code,200);
    assert.deepEqual(selected(reply.json),['factura']);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM skill_use').get().n,1000000);
    assert.equal(db.prepare('SELECT MIN(at) n FROM skill_use').get().n,now+3);
    assert.equal(db.prepare('SELECT MAX(at) n FROM skill_use').get().n,now+1000002);
  } finally {await app.stop();}
  await app.scope(null);
}
function addOwn(host,name) {
  db.prepare("INSERT INTO skill_use(at,host,folder,hash,op,harness) VALUES (?,?,?,'synthetic','read_resource',?)")
    .run(Date.now(),host,name,fixture.credentials[host].id);
}
async function verifyCancellation() {
  addOwn('claude','zulu');
  await app.start();
  try {
    const old=pending();
    await running(old);
    old.abort();
    assert.equal(await old.result,null);
    await checkPing('no remaining client');
    addOwn('openclaw','zulu');
    const begin=performance.now();
    const next=await app.request(list,{host:'claude'});
    assert.equal(selected(next.json)[0],'zulu');
    const elapsed=performance.now()-begin;
    console.log('next harness ms',elapsed.toFixed(2));
    assert(elapsed<2000,'the next harness waited behind an abandoned read');
    const retry=await app.request(list);
    assert.equal(selected(retry.json)[0],'zulu','cancelled snapshot reached the next call');
  } finally {await app.stop();}
}
async function verifyRenewal() {
  await app.start();
  try {
    const old=pending('codex');
    await running(old);
    addOwn('codex','zulu');
    const renew=pending('codex',init).result;
    await checkPing('renewal');
    const before=await old.result;
    assert.equal(before.code,200);
    assert.notEqual(selected(before.json)[0], 'zulu', 'the earlier request must use the earlier snapshot');
    const started=await renew;
    assert.equal(started.code,200);
    assert(started.json.result.serverInfo);
    assert.equal(selected((await app.request(list,{host:'codex'})).json)[0],'zulu','initialize reused an older in-flight rank');
  } finally {await app.stop();}
}
async function verifyRevoke() {
  await app.start();
  try {
    const job=pending('hermes');
    await running(job);
    await app.revoke('hermes');
    assert.equal((await job.result).code,401);
  } finally {await app.stop();}
}
async function verifyStop() {
  await app.start();
  const job=pending('hermes');
  try {
    await running(job);
    const start=performance.now();
    const stop=app.stop();
    await Promise.all([stop, job.result.catch(()=>null)]);
    console.log('shutdown ms',(performance.now()-start).toFixed(2));
    assert(performance.now()-start<1000,'ranking blocked shutdown');
  } finally {job.abort(); await app.stop();}
}
try {
  await verifySharedWork();
  await verifyStop();
  await verifyRenewal();
  await verifyCancellation();
  await verifyRevoke();
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  console.log('shared ranking, unrelated ping, session renewal, client cancellation, revocation and shutdown passed');
} finally {db.close();}
