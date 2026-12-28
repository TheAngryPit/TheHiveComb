import assert from 'node:assert/strict';
import {createFixture,modern} from './fixture.mjs';
using f=createFixture();
f.add('valid','Check metadata.','Local fixture.','? ["'+ 'x'.repeat(92) +'"]\n: value\n');
f.add('cycle','Check metadata.','Local fixture.','x: &x [*x]\n');
f.add('deep','Check metadata.','Local fixture.','x: '+ '['.repeat(80) + 'z' + ']'.repeat(80) +'\n');
f.add('keycycle','Check metadata.','Local fixture.','? &a [*a]\n: value\n');
f.add('excessnodes','Check metadata.','Local fixture.','x: ['+ Array(10010).fill('a').join(', ') +']\n');
f.add('keynestedcycle','Check metadata.','Local fixture.','? {[&x [*x], # note\n b]: one}\n: value\n');
f.add('keybomb','Check metadata.','Local fixture.','? {[&x [a, b], '+Array(110).fill('*x').join(', ')+', # note\n b]: one}\n: value\n');
f.add('fallbackdepth','Check metadata.','Local fixture.','? {'+'['.repeat(80)+'a, # note\n b'+']'.repeat(80)+': one}\n: value\n');
f.add('undefined','Check metadata.','Local fixture.','x: *absent\n');
f.add('aliases','Check metadata.','Local fixture.','x: &a [a, b]\ny: ['+ Array(110).fill('*a').join(', ') +']\n');
const app=await f.instance('blood');await app.start();
try {
 for(const name of ['valid','cycle','keycycle','deep','undefined','aliases','excessnodes','keynestedcycle','keybomb','fallbackdepth']) {
  const response=(await app.request(modern('skills/get',{uri:`skill://${name}/SKILL.md`}))).json;
  if(name==='valid') assert(response.result?.skill?.frontmatter);
  else assert.equal(response.error?.message,'Unknown skill',name);
  console.log('PASS',name);
 }
} finally {await app.stop();}
