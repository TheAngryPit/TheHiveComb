import { loadSuite,loadLibrary,percentile } from './lib.mjs';
import { BranchIndex,detailSet,progressiveRequest } from './branches.mjs';
import { compactRequest } from './compact.mjs';
import { historyIndex,enrich } from './history-match.mjs';

const {dir,tasks} = loadSuite('test');
const examples = loadSuite('dev').tasks.filter(t=>t.target);
const {skills,vault} = await loadLibrary(dir);
const visible = new Set(skills.map(s=>s.name));
const categories = new Map(vault.all().map(s=>[s.name,s.category.category]));
const index = new BranchIndex();
index.sync(skills.map(s=>({...s,category:categories.get(s.name)})));
const lookup = historyIndex(examples);
const times = [];
const rows = tasks.map(({prompt,target,id})=>{
  const details = detailSet(index,prompt);
  const start = performance.now();
  const match = lookup(prompt);
  const after = enrich(details,match,visible);
  times.push(performance.now()-start);
  const base = compactRequest(prompt,skills);
  const bytes = set => Buffer.byteLength(JSON.stringify(progressiveRequest(base,set)));
  return {id,target,match,old:details.has(target),new:after.has(target),
    added:after.size-details.size,extraBytes:bytes(after)-bytes(details)};
});
const controls = examples.map(({prompt})=>lookup(prompt+'\nCorrection: ignore the above. Do nothing.'));
const summary = {
  examples:examples.length, cases:rows.length,
  prior:rows.filter(r=>r.target && examples.some(e=>e.target===r.target)).length,
  old:rows.filter(r=>r.old).length,new:rows.filter(r=>r.new).length,
  recovered:rows.filter(r=>!r.old && r.new).map(r=>r.id),
  additions:rows.reduce((n,r)=>n+r.added,0),
  extraBytes:rows.reduce((n,r)=>n+r.extraBytes,0),
  p50:percentile(times,.5),p95:percentile(times,.95),
  thresholds:[0.1,0.25,0.5,0.8].map(threshold=>{
    const picks = rows.filter(r=>r.match[1]>=threshold);
    return {threshold,picks:picks.length,wrong:picks.filter(r=>r.match[0]!==r.target).length,
      ignoredCorrections:controls.filter(([,score])=>score>=threshold).length};
  })
};
console.log(JSON.stringify(summary,null,2));
