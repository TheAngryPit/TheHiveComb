import { BranchIndex, detailSet, progressiveRequest } from './branches.mjs';
import { loadLibrary, loadSuite, percentile } from './lib.mjs';
import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';
import { composerEvents } from '../evolution/preroll.mjs';
import { library } from '../evolution/scale.mjs';

const size = request => Buffer.byteLength(JSON.stringify({...request,model:'jev-latest'}));
const results = [];
for (const version of ['v2','v1']) {
  const { dir, tasks } = loadSuite('test',version);
  const { vault, skills } = await loadLibrary(dir);
  const categories = new Map(vault.all().map(s=>[s.name,s.category.category]));
  const visible = skills.map(s=>({ name:s.name, full:s.full, category:categories.get(s.name) }));
  const index = new BranchIndex();
  index.sync(visible);
  const rows = tasks.map(({prompt,target})=>{
    const base = buildPreloadRequest(prompt,skills,true);
    const selected = detailSet(index,prompt);
    const layered = progressiveRequest(base,selected);
    return { target, detail:selected.has(target), available:Object.hasOwn(layered.state.skills,target),
      original:size(base), bytes:size(layered) };
  });
  const targets = rows.filter(r=>r.target);
  results.push({version,targets:targets.length,detail:targets.filter(r=>r.detail).length,available:targets.filter(r=>r.available).length,
    original:rows.reduce((n,r)=>n+r.original,0),bytes:rows.reduce((n,r)=>n+r.bytes,0)});
  if(version !== 'v2') continue;
  let cancelled=0, submitted=0, changed=0, reused=0, details=0;
  for (const [i, task] of tasks.entries()) {
    let last = new Set();
    for (const event of composerEvents(task.prompt,i)) {
      if (event.kind === 'cancel') { cancelled++; break; }
      const next = detailSet(index,event.text);
      if (event.kind === 'submit') {
        submitted++;
        if (next.size !== last.size || [...next].some(name=>!last.has(name))) changed++;
        reused += [...next].filter(name=>last.has(name)).length;
        details += next.size;
      }
      last = next;
    }
  }
  results.push({preroll:{cancelled,submitted,changed,reused,details}});
  for (const count of [80,1000,10000]) {
    const input=library(vault.all(),count);
    const idx=new BranchIndex();
    const start=performance.now();
    idx.sync(input);
    const buildMs=performance.now()-start;
    const times=[];
    let ties=0, unique=0;
    for(const {prompt,target} of tasks) {
      const now=performance.now();
      const {expanded}=idx.rank(prompt);
      times.push(performance.now()-now);
      if(!target) continue;
      const cutoff=expanded[200]?.[1]??0;
      if(expanded[199]?.[1]===cutoff) ties++;
      if(expanded.slice(0,200).some(([name,score])=>name===target && score>cutoff)) unique++;
    }
    const before=performance.now();
    const changed=idx.update({...input[0],full:'A revised description.'});
    results.push({count,buildMs,changed,updateMs:performance.now()-before,medianMs:percentile(times,.5),p95Ms:percentile(times,.95),ties,aboveCutoff:unique});
  }
}
console.log(JSON.stringify(results,null,2));
