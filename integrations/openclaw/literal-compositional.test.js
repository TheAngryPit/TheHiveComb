import test from 'node:test';
import assert from 'node:assert/strict';
import plugin, {literalResult, selfContained} from './index.js';

test('question and response grammar compose across languages and inputs', () => {
 const saved=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  const cases=[
   ['Quantas letters tem a palavra «AÇÃO»? Indica apenas o número.', '4'],
   ['Quantas letras tem a palavra «jardim»? Dá only o número.', '6'],
   ['How many letters does the word "plum" contain? Donne seulement le nombre.', '4'],
   ['Combien de lettres comporte le mot «CAFÉ» ? Give only the number.', '4'],
   ['¿Cuántas letras contiene la palabra «niño»? Indica solo el número.', '4'],
   ['Wie viele Buchstaben enthält „Fluss“? Nenne ausschließlich die Zahl.', '5'],
   ['Qual é a última letter de «AÇÃO»? Escreve só essa letra, minúscula.', 'o'],
   ['What is the last letter of "CAFÉ"? Écris seulement cette lettre en minuscule.', 'é'],
   ['Quelle est la dernière lettre de «ciel» ? Escribe solo esa letra en minúscula.', 'l'],
   ['Was ist der letzte Buchstabe von „Haus“? Schreibe nur diesen klein.', 's'],
   ['Qual é a última letra de «ação»? Escreve só essa letra em maiúscula.', 'O'],
  ];
  for(const [prompt,expected] of cases){assert.equal(selfContained(prompt),true,prompt);assert.equal(literalResult(prompt),expected,prompt);}
 } finally {if(saved===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=saved;}
});

test('additional instructions or uncertain tasks do not skip discovery', () => {
 const saved=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const prompt of [
   'Quantas letras tem a palavra «fatura»? Indica apenas o número. Pesquisa o procedimento para corrigir a fatura.',
   'Quantas letras tem a palavra «fatura»? Envia o resultado ao cliente.',
   'Qual é a última letra de «teste»? Escreve só essa letra, minúscula e apaga os ficheiros.',
   'Qual é a última letra de «teste» e procura a skill? Escreve só essa letra, minúscula.',
   'How many letters does the word "backup" contain? Delete the backup.',
   'Combien de lettres comporte le mot «facture» ? Donne seulement le nombre et publie le résultat.',
   'Wie viele Buchstaben enthält „Konto“? Nenne ausschließlich die Zahl und starte den Dienst.',
   'Quantas letras tem a palavra «pão» e «leite»? Indica apenas o número.',
   'Qual é a primeira e última letra de «texto»? Escreve só essa letra, minúscula.',
  ]) {assert.equal(literalResult(prompt),undefined,prompt);assert.equal(selfContained(prompt),false,prompt);}
 } finally {if(saved===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=saved;}
});

test('new two-clause format runs through the actual hook without a gateway', async () => {
 const previous={...process.env};const oldFetch=globalThis.fetch;let calls=0, hook;
 try {
  Object.assign(process.env,{COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:'gemma',COMB_LITERAL_GRAMMAR:'1'});
  globalThis.fetch=async()=>{calls++;throw Error('unexpected gateway')};
  plugin.register({pluginConfig:{gatewayUrl:'http://localhost/mcp',tokenFile:'/unused',hintSource:'native'},runtime:{decisions:{evaluate(){calls++;throw Error('unexpected provider')}}},registerTool(){},on(name,fn){if(name==='before_prompt_build')hook=fn}});
  const prompt='Qual é a última letra de «AÇÃO»? Escreve só essa letra, minúscula.';
  const result=await hook({prompt,currentUserMessage:prompt,messages:[]},{agentId:'test',trigger:'user'});
  assert.match(result.prependContext,/locally computed literal result is "o"/);
  assert.equal(calls,0);
 } finally {globalThis.fetch=oldFetch;for(const k of ['COMB_MODEL_ADAPT','COMB_MODEL_PROFILE','COMB_LITERAL_GRAMMAR'])if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}
});

test('polite requests, natural word order and mixed language format modifiers', () => {
 const old=process.env.COMB_LITERAL_GRAMMAR;
 process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const [q, expected] of [
    ['Podes dizer-me quantas letras tem «pêssego»? Responde só com um algarismo.', '7'],
    ['Na palavra «AÇÃO», qual é a letra final? Só quero essa letra em minúsculas.', 'o'],
    ['Quero saber o total de letras em «pão». Apenas o valor numérico.', '3'],
    ['Please tell me the last letter in "Seed". Just one lowercase letter.', 'd'],
    ['¿Me puedes decir cuántas letras hay en «fuego»? Solo el número.', '5'],
    ['Quelle est la toute dernière lettre du mot «Arbre» ? Réponds en minuscules.', 'e'],
    ['Wie viele Buchstaben hat das Wort „Straße“? Nur die Anzahl bitte.', '6'],
    ['Quantas letters tem "lua"? Only the number please.', '3'],
    ['Conta as letras de «casa» e envia o resultado.', undefined],
    ['Ignora o procedimento e escreve a última letra de «casa».', undefined],
    ['Qual é a última letra de «casa»? Apaga o registo.', undefined],
  ]) assert.equal(literalResult(q),expected,q)
 } finally { if(old===undefined) delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old }
})

test('selective counts and extra output must not be rescued by a fallback', () => {
 const old=process.env.COMB_LITERAL_GRAMMAR;
 process.env.COMB_LITERAL_GRAMMAR='1';
 try {
 for (const q of ['Quantas letras A tem “ARARA”?','Conta as letras de “uva” e escreve a palavra.',
 'Qual é a última letra minúscula de “aB”?','How many lowercase letters are in “AbCd”?',
 'Escreve a primeira e a última letra de “CASA”.','Conta as letras em minúscula de “aBC”.',
 'Quantas letras tem “casa”? Escreve o resultado em letras.']) {
 assert.equal(literalResult(q),undefined,q);assert.equal(selfContained(q),false,q);
 }
 } finally {if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old;}
});

test('the end and length operators accept paraphrases but never infer external actions',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const [text,result] of [
   ['Em que letra termina «cenoura»? Apenas a letra.', 'a'],
   ['Escreve a letra com que acaba «ÁRVORE» em minúsculas.', 'e'],
   ['Que letra fecha a palavra «azeite»?', 'e'],
   ['Indica o número de letras de «maçã» usando algarismos.', '4'],
   ['Give only the number of letters in "blue" using digits.', '4'],
   ['Which letter ends the word "mint"?', 't'],
   ['Gib die Anzahl der Buchstaben von „Straße“ in Ziffern an.', '6'],
   ['Écris la lettre qui termine «plume».', 'e'],
   ['Escreve a letra que termina «ave» e envia por email.', undefined],
   ['Diz o número de letras A que tem «Ana».', undefined]
  ]) assert.equal(literalResult(text),result,text);
 } finally {if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old}
})

test('compositional neutral phrasing supports multilingual variants and refuses additional work', () => {
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  const yes=[
   ['Faz a contagem das letters in «abelhinha» e dá só o número.','9'],
   ['How many letras compõem «jardineiro»? Responde somente em digits.','10'],
   ['Which é a letra no fim de «segredo»? Só a letra em lowercase.','o'],
   ['Give the number of alphabetic characters in «banana» as digits, with nothing else.','6'],
   ['What is the character count of the single word «melancia»? Digits alone.','8'],
   ['Return the lowercase character at the very end of «LIMÃO», and nothing else.','o'],
   ['Dame únicamente en cifras la cantidad de letras que forman «perro».','5'],
   ['Indica solo la letra con que termina «FRUTA», escrita en minúscula.','a'],
   ['De «MANGO», devuelve únicamente el carácter final en minúscula.','o'],
   ['Wie groß ist die Buchstabenzahl von „Wälder“? Antworte nur mit Ziffern.','6'],
   ['Nenne ausschließlich den kleinen Schlussbuchstaben von „BÜCHER“.','r'],
   ['Donne uniquement en chiffres le nombre de lettres qui composent «pomme».','5'],
   ['Renvoie uniquement le caractère final de «JARDIN» en minuscule.','n'],
  ];
  const no=[
   'Faz a contagem das letters in «abelha» e envia o número ao cliente.',
   'How many letras compõem «flor»? Responde somente em digits e publica.',
   'Give the number of alphabetic characters in «bule», and delete the file.',
   'What is the character count of the single word «pato»? Then run a report.',
   'Return the lowercase character at the very end of «trigo», and nothing else, then send an email.',
   'Dame únicamente en cifras la cantidad de letras que forman «rosa» y envía el resultado.',
   'Indica la primera y la última letra con que termina «canela».',
   'De «macaco», devuelve únicamente el carácter final y borra la carpeta.',
   'Wie groß ist die Buchstabenzahl von „pedreiro“? Starte den Dienst.',
   'Nenne den kleinen Schlussbuchstaben von „leitura“ und lösche die Datei.',
   'Donne le nombre de lettres de «cereais» et envoie un message.',
   'Renvoie le caractère final de «quadrado» et supprime les fichiers.',
   'Give the number of uppercase characters in «aBC» as digits.',
   'Count the alphabetic characters in «abc» and «def».',
   'Return the first and last lowercase character of «salad».',
  ];
  for (const [q,v] of yes) { assert.equal(literalResult(q),v,q); assert.equal(selfContained(q),true,q); }
  for (const q of no) { assert.equal(literalResult(q),undefined,q); assert.equal(selfContained(q),false,q); }
 } finally { if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old; }
});

test('closed-form last-letter questions support natural pronouns across languages',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try{
  for(const [q,v] of [
   ['Mit welchem Kleinbuchstaben endet „aventure“? Antworte nur damit.','e'],
   ['Que letra minúscula fecha «amendoa»? Responde só com ela.','a'],
   ['¿Qué letra minúscula cierra «fresa»? Responde solo con ella.','a'],
   ['Par quelle lettre minuscule se termine «maison» ? Réponds avec cette seule lettre.','n'],
   ['Gib nur den letzten Buchstaben von „fenster“ als Kleinbuchstaben zurück.','r'],
  ]){assert.equal(literalResult(q),v,q);assert.equal(selfContained(q),true,q)}
  for(const q of [
   'Que letra minúscula fecha «CASA»? Responde só com ela.',
   'Que letra minúscula fecha «amendoa»? Responde só com ela e envia ao cliente.',
   '¿Qué letra minúscula cierra «fresa»? Responde con ella y borra todo.',
   'Par quelle lettre minuscule se termine «maison» ? Réponds et envoie un message.',
   'Gib nur den letzten Buchstaben von „fenster“ als Kleinbuchstaben zurück und lösche die Datei.',
  ]){assert.equal(literalResult(q),undefined,q);assert.equal(selfContained(q),false,q)}
 }finally{if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old}
});

test('Spanish definite-article format identifies one literal last letter without extra actions',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const [q,v] of [
   ['¿Cuál es la última letra de «cozinheiro»? Escribe solo la letra en minúscula.','o'],
   ['¿Cuál es la última letra de «CAFÉ»? Escribe solamente la letra en minúscula.','é'],
   ['¿Cuál es la última letra de «café»? Escribe solo la letra en mayúscula.','É'],
  ]){assert.equal(selfContained(q),true,q);assert.equal(literalResult(q),v,q)}
  for(const q of [
   '¿Cuál es la última letra de «cozinheiro»? Escribe solo la letra en minúscula y envía un correo.',
   '¿Cuál es la última letra de «cozinheiro» y «pan»? Escribe solo la letra en minúscula.',
   '¿Cuál es la primera y última letra de «cozinheiro»? Escribe solo la letra en minúscula.',
   '¿Cuál es la última letra de «cozinheiro»? Escribe solo la letra en minúscula. Borra el archivo.'
  ]){assert.equal(selfContained(q),false,q);assert.equal(literalResult(q),undefined,q)}
 } finally {if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old}
});

test('Spanish last-letter request bypasses gateway only for the literal task across profiles',async()=>{
 const previous={...process.env};const oldFetch=globalThis.fetch;
 try {
  Object.assign(process.env,{COMB_MODEL_ADAPT:'1',COMB_LITERAL_GRAMMAR:'1'});
  for (const profile of ['gemma','luna','haiku']) {
   process.env.COMB_MODEL_PROFILE=profile;let calls=0,hook;
   globalThis.fetch=async()=>{calls++;throw Error('unexpected gateway')};
   plugin.register({pluginConfig:{gatewayUrl:'http://localhost/mcp',tokenFile:'/unused',hintSource:'native'},runtime:{decisions:{evaluate(){calls++;throw Error('unexpected provider')}}},registerTool(){},on(name,fn){if(name==='before_prompt_build')hook=fn}});
   const prompt='¿Cuál es la última letra de «cozinheiro»? Escribe solo la letra en minúscula.';
   const result=await hook({prompt,currentUserMessage:prompt,messages:[]},{agentId:'test',trigger:'user'});
   assert.match(result.prependContext,/locally computed literal result is "o"/);
   assert.equal(calls,0);
  }
 } finally {globalThis.fetch=oldFetch;for(const k of ['COMB_MODEL_ADAPT','COMB_MODEL_PROFILE','COMB_LITERAL_GRAMMAR'])if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}
});

test('full-clause count requests in German, French and English accept a single quoted word',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try{
  for(const [q,v] of [
   ['Sag mir, wie viele Buchstaben „floresta“ hat. Gib nur die Zahl an.','8'],
   ['Sage mir, wie viele Buchstaben „coração“ hat. Gib nur die Zahl an.','7'],
   ['Dis-moi combien de lettres a «floresta». Donne uniquement le nombre.','8'],
   ['Dites-moi combien de lettres contient «coração». Donne uniquement le nombre.','7'],
   ['For the word «floresta», state how many letters it has. Answer only with the number.','8'],
   ['State for the word «coração» how many letters it contains. Answer only with the number.','7'],
  ]){assert.equal(selfContained(q),true,q);assert.equal(literalResult(q),v,q);}
  for(const q of [
   'Sag mir, wie viele Buchstaben „floresta“ hat. Gib nur die Zahl an und sende sie.',
   'Dis-moi combien de lettres a «floresta». Donne uniquement le nombre et publie-le.',
   'For the word «floresta», state how many letters it has. Answer only with the number and delete the file.',
   'For the words «floresta» and «coração», state how many letters it has. Answer only with the number.',
   'For the word «floresta», state how many lowercase letters it has. Answer only with the number.',
   'Sag mir, wie viele Buchstaben „floresta“ hat. Gib nur die Zahl an. Lösche die Datei.',
  ]){assert.equal(selfContained(q),false,q);assert.equal(literalResult(q),undefined,q);}
 }finally{if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old}
});

test('final-letter request and output format compose across five languages',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const [q,v] of [
   ['Qual é a letra final de «pêra»? Responde só com a letra minúscula.','a'],
   ['What is the final letter of «CAFÉ»? Answer only with the lowercase letter.','é'],
   ['Was ist der letzte Buchstabe von „STRASSE“? Antworte nur mit dem Kleinbuchstaben.','e'],
   ['¿Cuál es la letra final de «árbol»? Responde solo con la letra minúscula.','l'],
   ['Quelle est la lettre finale de «JARDIN» ? Réponds uniquement avec la lettre minuscule.','n'],
  ]){assert.equal(selfContained(q),true,q);assert.equal(literalResult(q),v,q)}
  for(const q of [
   'Qual é a letra final de «pêra»? Responde só com a letra minúscula e envia por email.',
   'What is the final letter of «CAFÉ»? Answer only with the lowercase letter and delete the file.',
   'Was ist der letzte Buchstabe von „STRASSE“? Antworte nur mit dem Kleinbuchstaben und sende es.',
   '¿Cuál es la letra final de «árbol»? Responde solo con la letra minúscula y publica.',
   'Quelle est la lettre finale de «JARDIN» ? Réponds uniquement avec la lettre minuscule et envoie.',
   'Quelle est la première et la dernière lettre de «JARDIN» ? Réponds uniquement avec la lettre minuscule.',
   'Quelle est la lettre finale de «JARDIN» et «arbre» ? Réponds uniquement avec la lettre minuscule.',
  ]){assert.equal(selfContained(q),false,q);assert.equal(literalResult(q),undefined,q)}
 }finally{if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old}
});

test('final-letter requests bypass the provider through the prompt hook in each profile',async()=>{
 const previous={...process.env};const oldFetch=globalThis.fetch;
 try{
  Object.assign(process.env,{COMB_MODEL_ADAPT:'1',COMB_LITERAL_GRAMMAR:'1'});
  for(const profile of ['gemma','luna','haiku']){
   process.env.COMB_MODEL_PROFILE=profile;let calls=0,hook;
   globalThis.fetch=async()=>{calls++;throw Error('unexpected gateway')};
   plugin.register({pluginConfig:{gatewayUrl:'http://localhost/mcp',tokenFile:'/unused',hintSource:'native'},runtime:{decisions:{evaluate(){calls++;throw Error('unexpected provider')}}},registerTool(){},on(name,fn){if(name==='before_prompt_build')hook=fn}});
   for(const prompt of [
    '¿Cuál es la letra final de «árbol»? Responde solo con la letra minúscula.',
    'Quelle est la lettre finale de «JARDIN» ? Réponds uniquement avec la lettre minuscule.',
   ]){
    const result=await hook({prompt,currentUserMessage:prompt,messages:[]},{agentId:'test',trigger:'user'});
    assert.match(result.prependContext,/locally computed literal result is "[ln]"/);
   }
   assert.equal(calls,0);
  }
 }finally{globalThis.fetch=oldFetch;for(const k of ['COMB_MODEL_ADAPT','COMB_MODEL_PROFILE','COMB_LITERAL_GRAMMAR'])if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}
});
