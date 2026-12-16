import { BranchIndex } from './branches.mjs';
import { bm25Index, bm25Search, loadLibrary, loadSuite, percentile } from './lib.mjs';
import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';

for (const version of ['v2','v1']) {
  const {dir,tasks} = loadSuite('test',version);
  const {vault,skills} = await loadLibrary(dir);
  const category = new Map(vault.all().map(s=>[s.name,s.category.category]));
  const visible = skills.map(s=>({...s,category:category.get(s.name)}));
  const index = new BranchIndex();
  index.sync(visible);
  const groups = Object.groupBy(visible,s=>s.category);
  const grouped = bm25Index(Object.entries(groups).map(([name,group])=>({name,full:group.map(s=>s.name+' '+s.full).join(' ')})));
  const flat = bm25Index(skills);
  const results = tasks.map(({prompt,target,id})=>{
    const start=performance.now();
    const {direct,expanded} = index.rank(prompt);
    const ms = performance.now()-start;
    const best = bm25Search(flat,prompt,skills.length).map(x=>x.skill.name);
    const paths = bm25Search(grouped,prompt,3).map(x=>groups[x.skill.name].map(s=>s.name));
    const hybrid = [...new Set([...best.slice(0,5),...paths.flat()])];
    return {id,prompt,target,ms,flat:best,one:paths[0]??[],hybrid,direct:direct.map(x=>x[0]),expanded:expanded.map(x=>x[0])};
  });
  const targets = results.filter(r=>r.target);
  const bytes = (prompt,list) => Buffer.byteLength(JSON.stringify({...buildPreloadRequest(prompt,list,true),model:'jev-latest'}));
  const original = results.reduce((sum,r)=>sum+bytes(r.prompt,skills),0);
  const report = {};
  for (const policy of ['one','hybrid','flat','direct','expanded']) {
    const sizes = ['one','hybrid'].includes(policy) ? [skills.length] : [10,20,30];
    for (const k of sizes) {
      const selected = r=>r[policy].slice(0,k);
      const lost = targets.filter(r=>!selected(r).includes(r.target)).map(r=>r.id);
      const total = results.reduce((sum,r)=>sum+bytes(r.prompt,skills.filter(s=>selected(r).includes(s.name))),0);
      report[policy+k]={kept:targets.length-lost.length,mean:targets.reduce((sum,r)=>sum+selected(r).length,0)/targets.length,bytes:total,miss:lost};
    }
  }
  console.log(JSON.stringify({version,targets:targets.length,controls:results.length-targets.length,original,p95:percentile(results.map(r=>r.ms),.95),report}));
}
