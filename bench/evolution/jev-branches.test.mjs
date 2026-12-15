import test from 'node:test';
import assert from 'node:assert/strict';
import { BranchIndex, detailSet, progressiveRequest } from '../jev-router/branches.mjs';
import { loadLibrary, loadSuite } from '../jev-router/lib.mjs';
import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';

const both = {name:'sign-release',full:'Audit security before a git release. Use when reviewing an application. Not for payments.'};
const other = {name:'payments',full:'Process card payments.'};

test('a single skill is reachable from overlapping categories and their children', () => {
  const index = new BranchIndex();
  assert.equal(index.sync([both,other]),2);
  assert.equal(index.sync([both,other]),0);
  const routes=index.rank('security release',100).branches.map(([key])=>key);
  assert.ok(routes.includes('git-ci-release'));
  assert.ok(routes.includes('security'));
  assert.ok(routes.includes('security/security'));
  assert.deepEqual(index.rank('payments').direct.map(([name])=>name),['payments']);
});

test('replacement, revocation and deletion clear postings, parents and children', () => {
  const index=new BranchIndex();
  index.sync([both,other]);
  assert.equal(index.update({...both,full:'Publish changelog.'}),true);
  assert.deepEqual(index.rank('security').expanded,[]);
  assert.equal(index.sync([other]),1);
  assert.deepEqual(index.rank('changelog').direct,[]);
  assert.equal(index.remove(other.name),true);
  assert.deepEqual(index.rank('payments').expanded,[]);
  assert.throws(()=>index.sync([both,both]),/Ambiguous/);
});

test('the request is limited to the caller view even when a stale suggestion is present', () => {
  const base=buildPreloadRequest('help',[other],true);
  assert.deepEqual(progressiveRequest(base,new Set([both.name])),base);
});

test('progressive delivery preserves all options in both orders and every explicit exclusion',async()=>{
  for (const version of ['v1','v2']) {
    const {dir,tasks}=loadSuite('test',version);
    const {skills}=await loadLibrary(dir);
    const index=new BranchIndex();
    index.sync(skills);
    for(const {prompt} of tasks) {
      const base=buildPreloadRequest(prompt,skills,true);
      const selected=detailSet(index,prompt);
      assert.ok(selected.size<=20);
      const request=progressiveRequest(base,selected);
      assert.deepEqual(request.questions,base.questions);
      assert.deepEqual(Object.keys(request.state.skills),Object.keys(base.state.skills));
      for(const [name,desc] of Object.entries(base.state.skills)) {
        const actual=request.state.skills[name];
        if(selected.has(name)) assert.deepEqual(actual,desc);
        assert.equal(actual.not_for,desc.not_for);
        assert.ok(desc.does.startsWith(actual.does));
      }
    }
  }
});
