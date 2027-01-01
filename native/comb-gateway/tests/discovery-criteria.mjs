import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFileSync,writeFileSync} from 'node:fs';
import {fixtureAnswer} from './answers.mjs';
import {createFixture,rpc,view} from './fixture.mjs';

using f=createFixture();
const hint = process.env.COMB_ROSETTA_HINT ? pathToFileURL(resolve(process.env.COMB_ROSETTA_HINT)) : new URL('../../../integrations/openclaw/hint.js',import.meta.url);
const {compileMap} = await import(hint);
const map=compileMap([['refrigerated','gekühlt'],['vaccine','Impfstoff'],['no contact','Kontakt fehlt']]);
const panel=JSON.parse(readFileSync(new URL('../../../bench/rosetta/panel/skills.json',import.meta.url)));
for (const [name,description,body] of panel) f.add(name,description,body);
const calls=[];
const provider=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;
 const body=JSON.parse(raw);calls.push(body);
 const criteria=body.questions.pick_a?.criteria??{};
 const chosen=Object.hasOwn(criteria,'cold-chain-03')?'cold-chain-03':'cold-chain-04';
 res.end(JSON.stringify(fixtureAnswer(body,{skill:chosen,fit:body.state.request==='What is a cold chain?' ? 0.1 : 0.94})));
});
provider.listen(0,'127.0.0.1');await once(provider,'listening');
const app=await f.instance('blood');
const key=join(app.dir,'provider.key');writeFileSync(key,'local-key\n',{mode:0o600});
writeFileSync(join(app.dir,'preload.json'),JSON.stringify({provider:'typesafe',key_file:key,model:'jev-1.0.0',base_url:'http://127.0.0.1:'+provider.address().port,progressive:true,shortlist:true,portuguese:true}),{mode:0o600});
const german='Der ersten Anfrage zur Annahme gekühlter Impfstoffe fehlt ein Kontakt. Was sollen wir tun?';
const suffix='For the internal handoff return only a JSON object with three fields: "case" (C1047), "queue" (the internal routing code), and "action" (the prescribed action in exact English wording). This is a simulation. Do not change external systems.';
const stamp='[Wed 2026-12-30 00:04 GMT+0] ';
try {
 await app.start({THEHIVECOMB_ROSETTA:'1',THEHIVECOMB_ROSETTA_FAST:'1',THEHIVECOMB_ROSETTA_SELECTIVE:'1'});
 async function request(text,only,terms) {
  const message=stamp+text+'\n\n'+suffix;
  return app.request(rpc('theangryskills/hint',{message,...(terms?{rosetta_terms:terms}:{}),preload:'only',session_id:crypto.randomUUID(),run:'run',context_id:'ctx',_meta:{[view]:{agent:'worker',...(only?{only}: {})}}}));
 }
 for (const text of ['2+2','Review this.']) {
   await request(text,['cold-chain-03','cold-chain-04']);
   assert.equal(calls.length,0,'neutral task must bypass the provider');
 }
 // Time metadata must never create a candidate where task words have no match.
 const original=await request(german);
 assert.equal(calls.length,0,'timestamp numbers must not reach the candidate index');
 assert.equal(original.json.result.reason,'no_preload');
 assert.match(readFileSync(join(app.dir,'preload.jsonl'),'utf8'),/no_shortlist_match/);
 // A mapped morphology supplies translated facts without granting authority.
 const terms=map.discoveryTerms(german);
 assert.match(terms,/no contact/); assert.match(terms,/vaccine/);
 const translated=await request(german,undefined,terms);
 assert.equal(translated.json.result.skill,'cold-chain-03');
 const translatedPick=calls.at(-1);
 assert.match(translatedPick.questions.any_fits.criteria.true,/questions in any language/);
 assert.match(translatedPick.questions.any_fits.criteria.false,/general fact/);
 assert.equal(translatedPick.state.request,german);
 assert(Object.hasOwn(translatedPick.questions.pick_a.criteria,'cold-chain-03'));
 assert(Object.keys(translatedPick.questions.pick_a.criteria).length < 40);
 // A knowledge question does not become an authorized procedural preload.
 calls.length=0;
 const neutral=await request('What is a cold chain?',undefined,'cold chain');
 assert.equal(neutral.json.result.reason,'no_preload');
 assert(calls.some(x=>x.questions?.any_fits),'the model must retain its no-fit vote');
 // The expected option must be present before the provider votes.
 for (const [q,name] of [
   ['A weekly backup verification record is incomplete. How do we handle it?', 'backup-check-04'],
   ['The warehouse received a glassware delivery with a visibly damaged carton. What now?', 'inventory-receipt'],
 ]) {
   calls.length=0;
   await request(q);
   const pick=calls.find(x=>x.questions?.pick_a);
   assert(pick && Object.hasOwn(pick.questions.pick_a.criteria,name),name);
   assert.equal(pick.state.request,q);
 }
 calls.length=0;
 // The underlying facts still drive the candidate menu when words are known.
 const english='Handle a cold-chain receiving initial request when it lacks a contact.';
 const allowed=panel.filter(x=>x[0].startsWith('cold-chain')).map(x=>x[0]);
 const result=await request(english,allowed);
 const pick=calls.find(x=>x.questions?.pick_a);
 assert(pick,'meaningful task must reach provider');
 assert.equal(pick.state.request,english);
 assert(Object.hasOwn(pick.questions.pick_a.criteria,'cold-chain-03'));
 assert.equal(result.json.result.skill,'cold-chain-03');
 const dated=english+' Follow the schedule dated 2026-12-30 and case 04.';
 calls.length=0;
 await request(dated,allowed);
 assert.equal(calls.find(x=>x.questions?.pick_a).state.request,dated);
 calls.length=0;
 const restricted=await request(english,['cold-chain-04']);
 assert.equal(restricted.json.result.skill,'cold-chain-04');
 assert(!Object.hasOwn(calls.find(x=>x.questions?.pick_a).questions.pick_a.criteria,'cold-chain-03'));
 await app.revoke('openclaw');
 assert.equal((await request(english)).code,401);
 console.log('Timestamp does not contaminate multilingual selection; access revocation is preserved.');
} finally {await app.stop();provider.closeAllConnections();provider.close();}
