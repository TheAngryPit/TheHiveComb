const determiner = '(?:o |a |as |os )?';
const amount = '(?:numero|total|quantidade|contagem)';
const end = '(?:final|terminal|ultima|ultimo)';
const lastPosition = '(?:no fim|na ultima posicao|mais a direita)';
const word = '(?:palavra |expressao de uma so palavra )?';
const valueAtEnd = `(?:de|em|na|da) ${word}value`;
const countTasks = [
 `(?:diz me )?quantas letras (?:compoem|formam|tem|existem) ${valueAtEnd}`,
 `(?:diz me )?quantas letras (?:compoem|formam) value`,
 `na palavra value quantas letras (?:se contam|existem|tem)`,
 `conta (?:cada letra|as letras) de value`,
 `qual e (?:a|o) ${amount} de letras ${valueAtEnd}`,
 `(?:podes |pode )?(?:indicar|indica) ${determiner}${amount} de letras ${valueAtEnd}`,
 `escreve em algarismos ${determiner}${amount} de letras que (?:formam|compoem) value`,
 `(?:sem mais explicacoes )?da ${determiner}${amount} de letras ${valueAtEnd}(?: em algarismos)?`,
 `quero (?:apenas |so )?${determiner}${amount} de letras que (?:ha|existem) em value`,
];
const lastTasks = [
 `qual (?:e )?a letra (?:com que|que) value (?:acaba|termina|fecha)`,
 `qual (?:e )?a letra que (?:acaba|termina|fecha) value`,
 `(?:tira|retira|extrai) de value a letra que (?:surge|aparece|esta) no fim`,
 `na palavra value (?:apresenta|indica|mostra) (?:apenas |so |somente )?a letra da ultima posicao(?: em minuscula)?`,
 `(?:quero |da |indica |escreve )?(?:apenas |so |somente )?a letra ${end} de value`,
 `(?:quero |da |indica |escreve )?(?:apenas |so |somente )?o ultimo (?:caracter|caractere) de value(?: em minuscula)?`,
 `(?:copia|escreve|mostra) em minuscula (?:apenas |so |somente )?o simbolo alfabetico no fim de value`,
 `de value (?:devolve|indica|mostra) (?:apenas |so |somente )?a letra ${lastPosition}(?: em minuscula)?`,
];
const numberOutput = '(?:(?:e )?(?:devolve|indica|apresenta|responde|da|escreve) )?(?:(?:so|apenas|somente|unicamente) )?(?:(?:o|a|com) )?(?:numero|quantidade|algarismo|algarismos|digitos)(?: ou algarismos)?|sem (?:texto adicional|mais explicacoes)';
const letterOutput = '(?:(?:e )?(?:escreve|indica|responde|devolve|da)(?: a)? )?(?:(?:so|apenas|somente|unicamente) )?(?:(?:a|com|essa) )?(?:essa )?(?:letra )?(?:pequena|minuscula|letra)(?: em minuscula)?|(?:e )?nada mais(?: em minuscula| sem maiusculas)?|(?:escreve|indica)(?: a)? isolada e em minuscula|sem maiusculas';
const countPatterns = countTasks.map(task => new RegExp(`^(?:${task})(?: (?:${numberOutput}))?$`, 'u'));
const lastPatterns = lastTasks.map(task => new RegExp(`^(?:${task})(?: (?:${letterOutput}))?$`, 'u'));

export function portugueseLiteral(normalized, value) {
 const text=normalized.replace(/[-,?.!]/gu,' ').trim().replace(/\s+/gu,' ');
 const units=[...new Intl.Segmenter('pt',{granularity:'grapheme'}).segment(value)];
 if(countPatterns.some(pattern=>pattern.test(text))) return String(units.length);
 if(lastPatterns.some(pattern=>pattern.test(text))) {
  const result=units.at(-1)?.segment;
  if (!result) return;
  return /\b(?:minuscula|minusculas|pequena|sem maiusculas)\b/u.test(text)
    ? result.toLocaleLowerCase('pt') : result;
 }
}
