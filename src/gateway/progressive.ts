import { categories } from '../vault/categories.js';
import { words } from '../vault/skills.js';
/**
 * The description split the way the router reads it: what the skill does, when to use it, what it is not for.
 */
export function structuredDescription(text: string): { does: string; use_when?: string; not_for?: string } {
  const notFor = /\s*Not for\s+(.*)$/su.exec(text);
  const head = notFor ? text.slice(0, notFor.index) : text;
  const useWhen = /\s*Use when\s+(.*)$/su.exec(head);
  const does = useWhen ? head.slice(0, useWhen.index) : head;
  return {
    does: does.trim(),
    ...(useWhen?.[1] === undefined ? {} : { use_when: useWhen[1].trim() }),
    ...(notFor?.[1] === undefined ? {} : { not_for: notFor[1].trim() }),
  };
}

type Entry = {name:string; full:string; category?:string};
const terms = (text:string) => new Set(words(text.normalize('NFKC')).map(w =>
  w.length > 4 ? w.replace(/(ing|ed|es|s)$/u, '') : w));
const keywords = categories.map<[string,Set<string>]>(c => [c.id, terms(c.keywords.join(' '))]);
const compare = (a:[string,number],b:[string,number]) => b[1]-a[1] || (a[0]<b[0] ? -1 : a[0]>b[0] ? 1 : 0);

export class BranchIndex {
  #entries = new Map<string,{full:string;category?:string;title:Set<string>;tokens:Set<string>;paths:Set<string>}>();
  #postings = new Map<string,Set<string>>();
  #branches = new Map<string,Set<string>>();

  remove(name:string) {
    const old = this.#entries.get(name);
    if (!old) return false;
    for (const [table, keys] of [[this.#postings,old.tokens],[this.#branches,old.paths]] as const) {
      for (const key of keys) {
        const set = table.get(key)!;
        set.delete(name);
        if (!set.size) table.delete(key);
      }
    }
    return this.#entries.delete(name);
  }

  update({name,full,category}:Entry) {
    const old = this.#entries.get(name);
    if (old && old.full === full && old.category === category) return false;
    const {does,use_when} = structuredDescription(full);
    const title = terms(name);
    const tokens = terms([name,does,use_when].join(' '));
    const paths = new Set<string>();
    if (category && category !== 'unclassified') paths.add(category);
    for (const [id, keys] of keywords) {
      for (const key of keys) {
        if (tokens.has(key)) {
          paths.add(id);
          paths.add(id+'/'+key);
        }
      }
    }
    this.remove(name);
    this.#entries.set(name,{full,category,title,tokens,paths});
    for (const [table, keys] of [[this.#postings,tokens],[this.#branches,paths]] as const) {
      for (const key of keys) {
        if (!table.has(key)) table.set(key,new Set());
        table.get(key)!.add(name);
      }
    }
    return true;
  }

  sync(visible:Entry[]) {
    const names = new Set(visible.map(s=>s.name));
    if (names.size !== visible.length) throw new Error('Ambiguous skill name in view');
    let changes = 0;
    for (const name of this.#entries.keys()) if (!names.has(name)) changes += Number(this.remove(name));
    for (const skill of visible) changes += Number(this.update(skill));
    return changes;
  }

  rank(prompt:string, branchCount = 3) {
    const scores = new Map<string,number>();
    const routes = new Map<string,number>();
    const count = this.#entries.size;
    for (const term of terms(prompt)) {
      const matches = this.#postings.get(term);
      if (!matches) continue;
      const weight = Math.log((count+1)/matches.size);
      for (const name of matches) {
        const row = this.#entries.get(name)!;
        const score = weight * (row.title.has(term) ? 2 : 1) / Math.sqrt(10+row.tokens.size);
        scores.set(name,(scores.get(name)??0)+score);
      }
    }
    for (const [name,score] of scores) {
      for (const path of this.#entries.get(name)!.paths) routes.set(path,(routes.get(path)??0)+score);
    }
    const branches = [...routes].map<[string,number]>(([path,total])=>[path,total/Math.sqrt(this.#branches.get(path)!.size)]).sort(compare).slice(0,branchCount);
    const expanded = new Map(scores);
    for (const [path,score] of branches) {
      for (const name of this.#branches.get(path)!) expanded.set(name,(expanded.get(name)??0)+score/branches.length);
    }
    return {direct:[...scores].sort(compare),expanded:[...expanded].sort(compare),branches};
  }
}

export function detailSet(index:BranchIndex, prompt:string, limit = 20) {
  const { direct, expanded } = index.rank(prompt);
  const selected = new Set(direct.slice(0, Math.ceil(limit * 0.75)).map(([name]) => name));
  for (const [name] of expanded) {
    if (selected.size >= limit) break;
    selected.add(name);
  }
  return selected;
}


const glossary = new Map(Object.entries({
  consulta:'query', consultas:'queries', lenta:'slow', demora:'slow', plano:'plan',
  desempenho:'performance', dados:'data', base:'database', tabela:'table',
  teste:'test', testes:'tests', falha:'failure', intermitente:'flaky', erros:'errors',
  chave:'key', segredo:'secret', credenciais:'credentials', rodar:'rotate',
  notas:'notes', lançamento:'release', versão:'version', atualização:'upgrade',
  limpar:'clean', limpa:'clean', duplicados:'duplicates', datas:'dates',
  incidente:'incident', cronologia:'timeline', tradução:'translation', interface:'ui',
  migração:'migration', migrar:'migrate', segurança:'security', vulnerabilidade:'vulnerability',
  dependência:'dependency', alertas:'alerts', ruído:'noise', alerta:'alert',
  revisão:'review', código:'code', alterações:'changes', ficheiro:'file',
  documentação:'documentation', guia:'guide', implementação:'implementation',
  servidor:'server', rotação:'rotation', equipa:'team', planeia:'plan',
  automatizar:'automate', automatiza:'automate', processo:'process', manual:'manual',
  produção:'production', relatório:'report', serviço:'service', projeto:'project',
  fuso:'timezone', hora:'time', horário:'timezone', diferença:'difference'
}));

export function lookupTerms(text:string) {
  const hints = new Set((text.toLowerCase().match(/\p{L}+/gu)??[]).map(t=>glossary.get(t)).filter(Boolean));
  return hints.size ? [text,...hints].join(' ') : text;
}
