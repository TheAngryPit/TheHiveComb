import { lookupTerms } from './pt-terms.mjs';
import { BranchIndex,detailSet } from './branches.mjs';
import { loadLibrary,loadSuite } from './lib.mjs';
import assert from 'node:assert/strict';

const probes = [
  ['fix-timezone-bugs','As reuniões aparecem com uma hora de diferença quando muda o horário de verão.'],
  ['triage-dependency-vulnerability','Saiu uma vulnerabilidade numa dependência indireta. Estamos expostos?'],
  ['tune-noisy-alerts','Recebemos dezenas de alertas inúteis por noite. Reduz o ruído.'],
  ['review-pull-request','Faz uma revisão destas alterações de código antes da aprovação.'],
  ['plan-db-migration','Planeia a migração da base de dados para o novo esquema.'],
  ['automate-manual-ops-task','Quero automatizar este processo manual de manutenção do servidor.'],
  ['write-migration-guide','Escreve um guia de migração para quem usa a versão anterior da biblioteca.'],
  ['design-oncall-rotation','Define a rotação de piquetes da equipa para cobrir todas as noites.'],
];
const {dir,tasks}=loadSuite('test');
const {skills,vault}=await loadLibrary(dir);
const categories=new Map(vault.all().map(s=>[s.name,s.category.category]));
const index=new BranchIndex();
index.sync(skills.map(s=>({...s,category:categories.get(s.name)})));
for(const cases of [probes,tasks.filter(t=>t.target).map(t=>[t.target,t.prompt])]){
  for(const expand of [false,true]){
    const results=cases.map(([name,prompt])=>{
      assert.ok(categories.has(name));
      const query=expand?lookupTerms(prompt):prompt;
      return {name,top:index.rank(query).direct.slice(0,5).some(([id])=>id===name),detail:detailSet(index,query).has(name),changed:query!==prompt};
    });
    console.log(JSON.stringify({n:cases.length,expand,changed:results.filter(r=>r.changed).length,top:results.filter(r=>r.top).length,miss:results.filter(r=>!r.detail).map(r=>r.name)}));
  }
}
