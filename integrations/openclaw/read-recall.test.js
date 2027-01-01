import test from 'node:test'
import assert from 'node:assert/strict'
import {rememberRead} from './index.js'
test('only bind a current authorized full read to its matching suggestion',()=>{
 const answer={name:'route',status:'ok',handle:'v:0123456789abcdef01234567',body:'A',revision:'v2',resources_total:0}
 const state=()=>({expectedRead:{key:'REF45',route:'local',skill:'route'}})
 const h=state()
 rememberRead(h,answer,'local')
 assert.equal(h.reference.handle,answer.handle)
 assert.equal(h.reference.text,undefined)
 assert.equal(h.reference.revision,'v2')
 for(const changes of [{status:'denied'},{name:'other'},{resources_total:1},{body:''},{revision:''},{handle:'bad'}]){
  const s=state();rememberRead(s,{...answer,...changes},'local');rememberRead(s,answer,'local');assert.equal(s.reference,undefined)
 }
 rememberRead(h,answer,'different')
 assert.equal(h.reference,undefined)
})

test('an unsuggested same-run read binds only one complete authorized result',()=>{
 const answer={name:'route',status:'ok',handle:'v:0123456789abcdef01234567',body:'A',revision:'v2',resources_total:0};
 const state=()=>({expectedRead:{key:'REF45',route:'local'}});
 const h=state();
 rememberRead(h,answer,'local');
 assert.equal(h.reference.skill,'route');
 assert.equal(h.reference.handle,answer.handle);
 rememberRead(h,answer,'local');
 assert.equal(h.reference.skill,'route');
 rememberRead(h,{...answer,name:'other',handle:'v:abcdef0123456789abcdef01'},'local');
 assert.equal(h.reference,undefined);
 rememberRead(h,answer,'local');
 assert.equal(h.reference,undefined);
 for(const invalid of [
  {...answer,status:'denied'},{...answer,resources_total:1},
  {...answer,revision:''},{...answer,handle:'bad'}
 ]){
  const h=state();rememberRead(h,invalid,'local');rememberRead(h,answer,'local');
  assert.equal(h.reference,undefined);
 }
 const other=state();rememberRead(other,answer,'other-route');assert.equal(other.reference,undefined);
 const changed=state();rememberRead(changed,answer,'local');rememberRead(changed,{...answer,revision:'v3'},'local');assert.equal(changed.reference,undefined);
});
