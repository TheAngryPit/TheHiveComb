import {readFile,stat} from "node:fs/promises";
const fold = s=>s.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
  .replace(/ß/g,"ss").replace(/[^\p{L}\p{N}]+/gu," ").trim()
  .replace(/\bmissing its\b/g,"missing").replace(/\blacks (?:a |an )?/g,"no ")
  .replace(/\bnao (?:tem|indica|inclui)\b/g,"sem").replace(/\bno (?:tiene|indica|incluye|hay|contiene)\b/g,"sin")
  .replace(/\bn (?:a|ont) pas (?:de|d)\b/g,"sans").replace(/\bn y a pas (?:de|d)\b/g,"sans")
  .replace(/\bne (?:fournit|mentionne|contient|precise|comporte|donne) (?:aucune?|pas (?:de|le|la))\b/g,"sans")
  .replace(/\bn (?:indique|inclut|a) (?:aucune?|pas de)\b/g,"sans")
  .replace(/\b(?:des|du|del)\b/g,"de")
  .replace(/\b(?:hat|haben) kein(?:e[nmrs]?)?\b/g,"ohne").replace(/\b(?:kein(?:e[nmrs]?)?|fehlt (?:die|der|das))\b/g,"ohne")
  .replace(/\b(doppelten|doppeltem)\b/g,"doppelter")
  .replace(/\b(?:record|registo|registro) [a-z]+[0-9][a-z0-9]*\b/g," ")
  .replace(/\b(?:sem|sans|sin) (data de|date de|fecha de)\b/g,"missing $1");
export function compileConcepts({terms,descriptions}) {
  const phrases=new Map();
  for(const group of terms)for(const word of group){
    const alias=fold(word), key=fold(group[0]);
    if(!alias || !key)throw Error("empty concept");
    phrases.set(alias,phrases.has(alias)&&phrases.get(alias)!==key?null:key);
  }
  const lengths=[...new Set([...phrases.keys()].map(k=>k.split(" ").length))].sort((a,b)=>b-a);
  function parse(s, missing=new Set()){
    const words=s.split(" "),keys=[];
    for(let i=0;i<words.length;i++){
      for(const length of lengths){
        if(i+length>words.length)continue;
        const k=words.slice(i,i+length).join(" ");
        if(!phrases.has(k))continue;
        const concept=phrases.get(k);
        const article=/^(the|an?|el|la|los|las|le|les|un|una|une|o|os|as|der|die|das|den)$/.test(words[i-1]);
        const before=words[i-(article?2:1)];
        if(/^(no|missing|without|sem|sin|sans|ohne|aucun|aucune)$/.test(before))missing.add(concept);
        keys.push(concept); i+=length-1;break;
      }
    }
    return keys;
  }
  const table=new Map();
  for(const description of descriptions){
    const [subject,condition,extra]=fold(description).split(" when ");
    if(!condition||extra!==undefined)continue;
    const pair=parse(subject),trigger=parse(condition),keys=[...pair,...trigger];
    if(pair.length!==2||trigger.length!==1||keys.includes(null)||new Set(keys).size!==3)continue;
    const id=keys.sort().join("|");
    const absence=/\b(no|missing)\b/.test(condition)&&!(/^(no |missing )/.test(trigger[0]));
    table.set(id,table.has(id)?null:{description,absence,conditionKey:trigger[0]});
  }
  return text=>{
    if(!text || text.length>1024)return;
    text=text.replace(/^((?:peux-tu|pouvez-vous) (?:traiter|examiner) (?:le dossier|le cas) [\p{L}\p{N}-]{1,40} en [\p{L} '’-]{2,60})\s*\?\s*(?=dans ce cas,)/iu,"$1. ");
    text=text.trim().replace(/^(?:bonjour[,!]?\s*)?(?:pouvez|pourriez)[-\s]+vous\s+m[’']aider\s*\?\s*/iu,"");
    if(!/^[^?!;\n]+\?$/u.test(text))return;
    const s=text.split(/[,.¿:]/u).map(fold).join(" | ");
    if(/\b(anymore|no longer|no (?:es|son|esta|estan|era|eran|fue|fueron|parece|se encuentra)|already|deja|ya|present|presente|presents|presentes|vorhanden|existe|existen|exists|but|aber|mais|pero|mas|however|rather|instead|unless|also|tambem|auch|y tambien|cancel|approve|change only|override|not|except|ignore|ignorez|ignorer|ignora|ignorar|ignorieren|instead|skip|never|nicht|kein|sauf|pas|jamais|ningun|ninguna|weder|exceto|salvo|nao|nunca|or|ou|oder|o bien|execute|delete|send|publish|apaga|apagar|envia|enviar|publica|publicar|executa|ejecutar|supprimer|envoyer|publier|ausfuhren|loschen|senden|veroffentlichen)\b/.test(s))return;
    const missing=new Set();
    const keys=parse(s,missing);
    if(keys.length!==3 || keys.includes(null))return;
    const item=table.get(keys.sort().join("|"));
    if(!item || [...missing].some(key=>key!==item.conditionKey))return;
    if(missing.has(item.conditionKey) && !item.absence && !/^(no |missing )/.test(item.conditionKey))return;
    if(!item.absence || missing.has(item.conditionKey))return item.description;
  };
}
let cached;
export async function approvedConcept(text){
  const file=process.env.COMB_CONCEPT_CATALOG;
  if(!file||!text)return;
  try {
    const info=await stat(file,{bigint:true});
    if(!info.isFile()||(info.mode&63n)||info.uid!==BigInt(process.getuid())||info.size>2000000n)return;
    const key=[file,info.dev,info.ino,info.ctimeNs].join(":");
    if(key!==cached?.key)cached={key,match:compileConcepts(JSON.parse(await readFile(file,"utf8")))};
    return cached.match(text);
  } catch {return;}
}
