import { bm25Index,bm25Search,loadSuite,loadLibrary,percentile } from './lib.mjs';
import { BranchIndex,detailSet,progressiveRequest } from './branches.mjs';
import { compactRequest } from './compact.mjs';
import { fuse } from './history-match.mjs';

for (const version of ['v2','v1']) {
  const {dir,tasks} = loadSuite('test',version);
  const {skills,vault} = await loadLibrary(dir);
  const categories = new Map(vault.all().map(s=>[s.name,s.category.category]));
  const index = new BranchIndex();
  index.sync(skills.map(s=>({...s,category:categories.get(s.name)})));
  const flat = bm25Index(skills);
  const rows = tasks.map(({prompt,target,id})=>{
    const start = performance.now();
    const best = bm25Search(flat,prompt,skills.length).filter(x=>x.score>0).map(x=>x.skill.name);
    const expanded = index.rank(prompt).expanded.map(([name])=>name);
    const fused = fuse([best,expanded],20);
    const ms = performance.now()-start;
    const base = compactRequest(prompt,skills);
    const original = detailSet(index,prompt);
    const union = new Set([...original,...best.slice(0,20)]);
    const sets = {original,union,bm25:new Set(best.slice(0,20)),fused};
    return {id,target,ms,sets,bytes:key=>Buffer.byteLength(JSON.stringify({...progressiveRequest(base,sets[key]),model:'jev-latest'}))};
  });
  for (const key of ['original','bm25','fused','union']) {
    console.log(JSON.stringify({version,key,targets:rows.filter(r=>r.target).length,
      missed:rows.filter(r=>r.target&&!r.sets[key].has(r.target)).map(r=>r.id),
      bytes:rows.reduce((n,r)=>n+r.bytes(key),0),
      ...(key==='fused'?{p95:percentile(rows.map(r=>r.ms),.95)}:{})}));
  }
}
