import { lookupTerms } from './pt-terms.mjs';
import assert from 'node:assert/strict';
import { loadLibrary,loadSuite,percentile } from './lib.mjs';
import { historyIndex } from './history-match.mjs';
import { BranchIndex,detailSet,progressiveRequest } from './branches.mjs';
import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';
import { prepare } from './prepared.mjs';

const pairs = [
  ['debug-slow-query','A consulta SQL das encomendas demora um minuto. Analisa o plano e identifica o gargalo.','The orders SQL query takes a minute. Find the bottleneck in its execution plan.'],
  ['write-dockerfile','Cria um Dockerfile para esta API Node com duas fases de build.','Build a two-stage Dockerfile for this Node API.'],
  ['write-release-notes','Resume as mudanças desta versão em notas de lançamento para clientes.','Turn the changes in this version into release notes for customers.'],
  ['debug-flaky-test','O teste de pagamentos falha uma vez em cinquenta. Descobre a causa da intermitência.','The billing test fails once every fifty runs. Find the source of the flakiness.'],
  ['rotate-leaked-credential','Publiquei uma chave da API por engano. Preciso de a revogar e rodar.','I published an API key by mistake. Help me revoke and rotate it.'],
  ['clean-messy-csv','Limpa este CSV de fornecedores com linhas duplicadas e datas inconsistentes.','Clean this vendor CSV with duplicate rows and inconsistent dates.'],
  ['write-postmortem','O incidente terminou. Escreve a análise pós-incidente com cronologia e ações.','The outage is over. Write the postmortem with a timeline and follow-up actions.'],
  ['internationalize-ui','Prepara a interface para tradução e extrai os textos dos botões.','Prepare the UI for translation and extract the button strings.'],
];
const {dir,tasks} = loadSuite('test');
const {skills,vault} = await loadLibrary(dir);
const categories = new Map(vault.all().map(s=>[s.name,s.category.category]));
const view = skills.map(s=>({...s,category:categories.get(s.name)}));
const history = historyIndex(loadSuite('dev').tasks.filter(t=>t.target));
const index = new BranchIndex();
index.sync(view);
const revision = Symbol();
const ready = prepare(view,revision);
const original = prompt=>JSON.stringify({...progressiveRequest(buildPreloadRequest(prompt,view,true),detailSet(index,prompt)),model:'jev-latest'});
const prompts = tasks.map(t=>t.prompt);
for (const [lang,pos] of [['pt',1],['pt-expanded',1],['en',2]]) {
  const cases = pairs.map(pair=>({target:pair[0],prompt:pair[pos]}));
  if(lang!=='pt-expanded') for (const {prompt} of cases) prompts.push(prompt,prompt+(pos===1?' Afinal, cancela tudo.':' Actually, cancel everything.'));
  for (const fraction of [.5,1]) {
    let baseline=0, assisted=0, changes=0, detailed=0;
    for (const {prompt,target} of cases) {
      assert.ok(categories.has(target));
      const partial = prompt.slice(0,Math.floor(prompt.length*fraction));
      const draft = lang==='pt-expanded'?lookupTerms(partial):partial;
      const top = index.rank(draft).direct.slice(0,5).map(([name])=>name);
      const [name,score] = history(draft);
      const next = [...top];
      if (score>=.1 && categories.has(name) && !top.includes(name)) {
        next.splice(4,1,name);
        changes++;
      }
      baseline+=Number(top.includes(target));
      assisted+=Number(next.includes(target));
      detailed+=Number(detailSet(index,draft).has(target));
    }
    console.log(JSON.stringify({lang,fraction,baseline,assisted,changes,detailed}));
  }
}
const times = [[],[]];
for(let round=0;round<=10;round++) for(const prompt of prompts) {
  const outputs=[];
  for(const arm of [round%2,1-round%2]) {
    const start=performance.now();
    outputs[arm]=arm?ready(prompt,revision):original(prompt);
    if(round) times[arm].push(performance.now()-start);
  }
  assert.equal(outputs[0],outputs[1]);
}
console.log(JSON.stringify({prompts:prompts.length,ms:times.map(t=>({n:t.length,p50:percentile(t,.5),p95:percentile(t,.95)}))}));
