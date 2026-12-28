import assert from 'node:assert/strict';
import {writeFileSync,symlinkSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createFixture,rpc,tool,view} from './fixture.mjs';
const bins=process.argv.slice(2);assert.equal(bins.length,2);
for(const [size,aliases] of [[63,false],[64,false],[65,false],[140,false],[140,true]]){
 using f=createFixture();
 for(let i=0;i<size;i++){
  const n='item-'+String(i).padStart(3,'0');
  const {dir}=f.add(n,'Review '+n,'Procedure '+n,i===9?'disable-model-invocation: true\n':'');
  if(i===50){mkdirSync(join(dir,'nested'));writeFileSync(join(dir,'nested','part.txt'),'real resource');}
 }
 if(aliases){symlinkSync(join(f.vault,'item-050'),join(f.vault,'aa-alias'));symlinkSync(join(f.vault,'item-050'),join(f.vault,'zz-alias'));}
 const apps=[];
 try{
  for(let i=0;i<2;i++){process.env.COMB_BINARY=bins[i];const a=await f.instance('blood','app'+i);apps.push(a);await a.start();}
  const compare=async(msg)=>{let expected;for(const a of apps){const r=await a.request(msg);assert.equal(r.code,200);expected??=r.json;assert.deepEqual(r.json,expected);}return expected;};
  assert.equal((await compare(rpc('theangryskills/library'))).result.total_skills,size);
  await compare(rpc('theangryskills/library',{projection:'names',_meta:{[view]:{model_invocable:true}}}));
  const loaded=await compare(tool('load',{name:'item-050'}));
  const out=loaded.result.structuredContent;
  assert.equal(out.resources.length,1);
  const res=await compare(tool('read_resource',{handle:out.resources[0].handle}));
  assert.match(JSON.stringify(res),/real resource/);
  for(const a of apps)await a.scope(['item-050']);
  assert.equal((await compare(rpc('theangryskills/library'))).result.total_skills,1);
  for(const a of apps)await a.revoke('openclaw');
  for(const a of apps)assert.equal((await a.request(rpc('theangryskills/library'))).code,401);
  console.log('parallel catalog '+size+', content, resources, scope, revoke, aliases='+aliases+' pass');
 }finally{for(const a of apps)await a.stop()}
}
