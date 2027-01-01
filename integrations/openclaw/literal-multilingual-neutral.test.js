import test from 'node:test';
import assert from 'node:assert/strict';
import plugin, {selfContained, literalResult} from './index.js';

test('independent Portuguese and multilingual literal questions', () => {
 const old=process.env.COMB_LITERAL_GRAMMAR;
 process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for (const [prompt, expected] of [
   ['Conta quantas letras existem em «relâmpago». Escreve só o número.', '9'],
   ['Qual é o número de letras da palavra «mar»?', '3'],
   ['Qual a última letra de «AÇÃO» em minúscula?', 'o'],
   ['Indica a última letra de «ação» em maiúscula.', 'O'],
   ['Count the letters in "willow" and return only the number.', '6'],
   ['Give only the final letter of "Moss" in lowercase.', 's'],
   ['Zähle die Buchstaben von „Kerze“ und gib nur die Zahl aus.', '5'],
   ['Cuenta las letras de «ventana» y escribe solo el número.', '7'],
   ['Compte les lettres de «forêt» et écris uniquement le nombre.', '5'],
   ['Conta as letters de "oliveira" e devolve apenas o número.', '8'],
   ['Indica somente a last letter de "Globo" em minúscula.', 'o'],
  ]) { assert.equal(selfContained(prompt),true,prompt);assert.equal(literalResult(prompt),expected,prompt); }
 } finally {if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old;}
});

test('ambiguous or consequential requests still go through discovery', () => {
 const old=process.env.COMB_LITERAL_GRAMMAR; process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for (const prompt of [
   'Qual é o procedimento para corrigir uma fatura?',
   'Conta as letras de «fatura» e procura o procedimento para corrigir a fatura.',
   'Conta as letras de «teste» e envia o resultado ao cliente.',
   'Indica a última letra de «teste» e apaga os ficheiros.',
   'Cuenta las letras de «prueba» y envía el resultado.',
   'Zähle die Buchstaben von „Konto“ und lösche die Datei.',
   'Compte les lettres de «facture» et cherche le règlement.',
   'Count the letters of "backup" and run the backup skill.',
   'Give the first and last letter of "globe".',
   'Quantas letras têm «pão» e «leite»?',
   'Conta os caracteres de «café».',
  ]) {assert.equal(literalResult(prompt),undefined,prompt);assert.equal(selfContained(prompt),false,prompt);}
 } finally {if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old;}
});

test('the prompt hook handles a Portuguese literal without a provider or gateway call', async () => {
 const prev={...process.env};const oldFetch=globalThis.fetch;let hook,calls=0;
 try {
  Object.assign(process.env,{COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:'gemma',COMB_LITERAL_GRAMMAR:'1'});
  globalThis.fetch=async()=>{calls++;throw Error('unexpected gateway')};
  plugin.register({pluginConfig:{gatewayUrl:'http://localhost/mcp',tokenFile:'/unused',hintSource:'native'},runtime:{decisions:{evaluate(){calls++;throw Error('unexpected provider')}}},registerTool(){},on(name,fn){if(name==='before_prompt_build')hook=fn}});
  const prompt='Quantas letras existem em «folha»? Responde somente com o número.';
  const out=await hook({prompt,currentUserMessage:prompt,messages:[]},{agentId:'test',trigger:'user'});
  assert.match(out.prependContext,/locally computed literal result is "5"/);
  assert.equal(calls,0);
 } finally {globalThis.fetch=oldFetch;for(const k of ['COMB_MODEL_ADAPT','COMB_MODEL_PROFILE','COMB_LITERAL_GRAMMAR'])if(prev[k]===undefined)delete process.env[k];else process.env[k]=prev[k];}
});
