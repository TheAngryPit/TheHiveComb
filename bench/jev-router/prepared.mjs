import { lookupTerms } from './pt-terms.mjs';
import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';
import { BranchIndex, detailSet, progressiveRequest } from './branches.mjs';

// One disposable template per authorized catalog revision.
export function prepare(skills, revision, locale) {
  if (!revision || !skills.length || skills.length > 200) throw new RangeError('Invalid view');
  const index = new BranchIndex();
  index.sync(skills);
  const template = buildPreloadRequest('',skills,true);
  const full = template.state.skills;
  const short = progressiveRequest(template,new Set()).state.skills;
  const names = Object.keys(full);
  return (prompt,current) => {
    if (revision !== current) throw new Error('View changed');
    const chosen = detailSet(index,locale==='pt'?lookupTerms(prompt):prompt);
    const descriptions = Object.fromEntries(names.map(name=>[name,chosen.has(name)?full[name]:short[name]]));
    return JSON.stringify({...template,state:{...template.state,request:prompt,skills:descriptions},model:'jev-latest'});
  };
}
