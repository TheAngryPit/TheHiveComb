import {portugueseLiteral} from "./literal-portuguese.js";
const quantity = '(?:quantas|quantos|cuantas|cuantos|how many|wie viele|combien de)';
const letters = '(?:letras|letters|lettres|buchstaben)';
const singular = '(?:letra|letter|lettre|buchstabe|buchstaben)';
const word = '(?:(?:a|the|la|le|das|o) (?:palavra|palabra|word|mot|wort) )?';
const subjectVerb = '(?:tem|tiene|contiene|contain|contains|enthalt|comporte|contient)';
const count = new RegExp(`^(?:${quantity} ${letters} ${subjectVerb} ${word}value|how many ${letters} does ${word}value contain)$`, 'u');
const last = new RegExp(`^(?:(?:qual e a|cual es la|what is the|was ist der|quelle est la) (?:ultima|last|letzte|derniere) ${singular} (?:de|of|von) value)$`, 'u');
const countRequests = [
  /^(?:sag|sage) mir wie viele buchstaben value hat$/u,
  /^(?:dis|dites)[ -]moi combien de lettres (?:a|contient) value$/u,
  /^(?:for the word value state|state for the word value) how many letters it (?:has|contains)$/u,
];
const countFormats = [
  /^gib nur die zahl an$/u,
  /^donne uniquement le nombre$/u,
  /^answer only with the number$/u,
];
const lastFinalRequest = /^(?:(?:qual e a letra final de|what is the final letter of|was ist der letzte buchstabe von|cual es la letra final de|quelle est la lettre finale de) value)$/u;
const lastFinalFormat = /^(?:responde (?:so|apenas) com a letra minuscula|answer only with the lowercase letter|antworte nur mit dem kleinbuchstaben|responde solo con la letra minuscula|reponds uniquement avec la lettre minuscule)$/u;
const numberFormat = /^(?:indica|give|nenne|donne|da|diz|responde|responda|respondez) (?:apenas|only|solo|ausschliesslich|nur|somente|seulement|so|just) (?:o|the|el|die|le)?\s*(?:numero|number|zahl|nombre)$/u;
const letterFormat = /^(?:escreve|escribe|write|schreibe|ecris|indica|diz) (?:so|solo|solamente|just|only|nur|somente|seulement|apenas) (?:essa letra|esa letra|that letter|diesen|cette lettre|a letra|la letra|the letter) (?:(?:em|en|in) )?(?:minuscula|lowercase|klein|kleinbuchstaben|minuscule|maiuscula|mayuscula|uppercase|grossbuchstaben|majuscule)$/u;

export function compositionalLiteral(input, literal) {
  const text = input.trim().replace(/^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [^\]\n]{10,60}\] /, '');
  const values = [...text.matchAll(literal)];
  if (values.length !== 1) return;
  const value = values[0][0].slice(1, -1).trim();
  if (!/^\p{L}[\p{L}\p{M}]*$/u.test(value)) return;
  const normalized = text.replace(literal, ' value ').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/gu,'ss').replace(/^¿/, '');
  if (/[^\p{L}\s,.?!¿’'-]/u.test(normalized)) return;
  const parts = normalized.split(/[.?!]/u).map(s => s.replace(/,/gu, ' ').trim().replace(/\s+/gu, ' ')).filter(Boolean);
  if (parts.length > 2) return;
  if (parts.length === 2 && !outputOnly(parts[1])) return;
  const portuguese = portugueseLiteral(normalized, value);
  if (portuguese !== undefined) return portuguese;
  const natural = naturalLiteral(normalized, value);
  if (natural !== undefined || parts.length !== 2) return natural;
  if ((count.test(parts[0]) && numberFormat.test(parts[1])) ||
      countRequests.some((pattern, i) => pattern.test(parts[0]) && countFormats[i].test(parts[1]))) {
    return String([...new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(value)].length);
  }
  if ((last.test(parts[0]) && letterFormat.test(parts[1])) ||
      (lastFinalRequest.test(parts[0]) && lastFinalFormat.test(parts[1]))) {
    const result = [...new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(value)].at(-1)?.segment;
    return /\b(?:maiuscula|mayuscula|uppercase|grossbuchstaben|majuscule)\b/u.test(parts[1])
      ? result?.toLocaleUpperCase('und') : result?.toLocaleLowerCase('und');
  }
}

const vocabulary = s => new Set(s.trim().split(/\s+/u));
const outputUnits = vocabulary('zahl anzahl nombre number numero valor algarismo algarismos digits digit digitos cifra cifras chiffre chiffres ziffer ziffern letra letter lettre kleinbuchstaben minuscule minuscules minuscula minusculas lowercase maiuscula uppercase grossbuchstaben majuscule quantidade klein damit ela ella');
function outputOnly(part) {
 const tokens=part.replace(/[-’']/gu,' ').match(/\p{L}+/gu) ?? [];
 const extra=new Set(['digitos','seule','maiuscula','mayuscula']);
 const forbidden=new Set(['word','palavra','palabra','wort','mot','and','und','et','e','y']);
 return tokens.length>0 && tokens.length<=16 && tokens.every(t=>(connectors.has(t)||extra.has(t))&&!forbidden.has(t)) && tokens.some(t=>outputUnits.has(t));
}
const connectors = vocabulary(`
 usando utilise utilisee using use utilize utilizant utilizando utiliza com apenas algarismos
 cifras algarismo em forma formato sob somente unicamente exclusivamente so quelle qui termine
 finit final derniere quel fin avec par uniquement termina termina-se acaba acaba-se finaliza
 fecha ultima ultimo cierra al solo solamente end at ends ending which with the of by
 endbuchstaben endbuchstabe endet letzten letzter am ende mit an als gib zahl ziffern value a as
 o os um uma de da das do dos no na nas nos por favor para e me podes pode poderias podia
 consegue consegues dizer dizerme diz diga quero saber se ha tem contem existem possui que sao
 qual quantas quantos total numero quantidade conta contar contagem palavra letras letra texto
 how many does please tell could can you would like i to know is are there in this for what
 number count word contain contains has have letters last letter and cuantas cuantos contiene
 tiene hay en la el las los del una un puedes decir dime cual palabra cuenta y dernier tout toute
 combien comporte contient le les du mot lettre lettres est donne nombre il t dans et wie viele
 hat enthalt wort was ist der die den des dem von im ein eine einer bitte buchstaben buchstabe
 letzte anzahl zahle und indica indicar indique responde responda devolve retorna escreve escreva
 essa esta resultado minuscula minusculas numerico valor return give output only just write reply
 answer respond that one lowercase lower case digit digits single result numeric alone escribe
 esa di entrega ecris reponds cette seulement minuscule minuscules chiffre chiffres nenne nur aus
 ziffer klein kleinbuchstaben diesen schreibe ausschliesslich
 faz compoem fim characters character alphabetic very nothing else
 dame unicamente cantidad forman escrita devuelve caracter gross buchstabenzahl
 antworte kleinen schlussbuchstaben composent renvoie con caractere welchem damit ela ella seule zuruck
`);
const matchesAny = (tokens, set) => tokens.some(t => set.has(t));
const lastWords = vocabulary('termina acaba finaliza fecha cierra termine finit fin end ends ending endbuchstaben endbuchstabe schlussbuchstaben endet ende fim ultima ultimo last final derniere letzte letzten');
const unitWords = vocabulary('kleinbuchstaben endbuchstabe endbuchstaben schlussbuchstaben character caracter caractere letra letter lettre buchstabe buchstaben');
const quantities = vocabulary('quantas quantos contar conta contagem cantidad cuantas cuantos cuenta count combien zahle anzahl buchstabenzahl');
const plurals = vocabulary('letras letters lettres buchstaben buchstabenzahl character characters');
const lowerWords = vocabulary('minuscula minusculas lowercase lower minuscule minuscules klein kleinen kleinbuchstaben');
function naturalLiteral(normalized, value) {
 const tokens = normalized.replace(/[-’']/gu,' ').match(/\p{L}+/gu) ?? [];
 if (tokens.length>36 || tokens.filter(t=>t==='value').length!==1 || !tokens.every(t=>connectors.has(t))) return;
 if(tokens.includes('zuruck') && !/\bgib\b.*\bzuruck\b/u.test(normalized)) return;
 const count=matchesAny(tokens,quantities)||/\b(?:number of alphabetic characters|how many|wie viele|(?:total|numero|number|nombre) (?:de|of) (?:letras|letters|lettres))\b/u.test(normalized);
 const last=matchesAny(tokens,lastWords);
 if (count===last) return;
 const units=[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value)];
 if(count && tokens.some(t=>t==='character'||t==='characters') && !/^[a-z]+$/iu.test(value))return;
 if(count && matchesAny(tokens,plurals) && !matchesAny(tokens,lowerWords) && !tokens.some(t=>['letter','letra','lettre','buchstabe'].includes(t))){
  if(units.length>9 && /\b(?:um algarismo|one digit|eine ziffer|un chiffre)\b/u.test(normalized))return;
  return String(units.length);
 }
 if(last && matchesAny(tokens,unitWords) && !tokens.some(t=>['number','numero','nombre','zahl','digit','digits','algarismo'].includes(t))){
  const end=units.at(-1)?.segment;
  return matchesAny(tokens,lowerWords)?end.toLocaleLowerCase('und'):end;
 }
}

export function ambiguousExercise(input, literal) {
 if(typeof input!=='string'||input.length>500) return false;
 const s=input.replace(literal,' TERM ').normalize('NFD').replace(/\p{M}/gu,'').replace(/ß/gu,'ss').toLowerCase();
 if (!s.includes('term')) return false;
 const clauses=s.split(/[.?!]/u).map(x=>x.trim()).filter(Boolean);
 if (clauses.length===2 && !outputOnly(clauses[1])) return true;
 const count=/\b(?:quantas|cuantas|combien|count|conta|contar|cuenta|compte|zahle|how many|wie viele|quantidade|contagem|numero|number|nombre)\b/u.test(s);
 if(count && /\b(?:lowercase|uppercase|lower case|upper case|minusculas?|maiusculas?|minuscules?|majuscules?|kleinbuchstaben|grossbuchstaben|em letras|in words|por extenso|en palabras|en lettres|letras [a-z] (?:que |quais )?(?:tem|ha|existem|contem)|letters? [a-z] (?:are|in)|(?:escreve|escribe|write|copy|repeat|repete|recopie) (?:a |the |la )?(?:palavra|word|mot|palabra))\b/u.test(s))return true;
 if (/\b(?:primeira|first|second|segunda|premiere|primera|erste)\b/u.test(s) && /\b(?:ultima|last|derniere|letzte|final)\b/u.test(s))return true;
 const source=input.match(literal)?.[0]?.slice(1,-1);
 if(source && source===source.toLowerCase() && !/\b(?:uppercase|maiuscula|majuscule)\b/u.test(s))return false;
 return /\b(?:letra|letter|lettre) (?:em )?(?:minuscula|maiuscula|lowercase|uppercase|minuscule|majuscule) (?:de|of|in|du|da|fecha|cierra|termine|ends)\b|\b(?:last|final) (?:lowercase|uppercase) letter\b|\bkleinbuchstaben endet\b/u.test(s);
}
