import test from 'node:test';
import assert from 'node:assert/strict';
import plugin, {selfContained,literalResult} from './index.js';

test('Portuguese operations compose with output forms and accented inputs',()=>{
 const prev=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const [prompt,answer] of [
   ['Diz-me quantas letras formam «amêndoa», somente o número.', '7'],
   ['Na palavra «pêssego», quantas letras existem? Indica só o número.', '7'],
   ['Conta as letras de «melão» e apresenta apenas a quantidade.', '5'],
   ['Qual é o total de letras da palavra «pão»? Responde com dígitos.', '3'],
   ['Podes indicar a contagem de letras em «avião», sem texto adicional?', '5'],
   ['Qual é a letra que termina «PAPÉIS»? Escreve só essa letra, minúscula.', 's'],
   ['Retira de «FAÇADE» a letra que aparece no fim e escreve só essa letra pequena.', 'e'],
   ['Na palavra «CHÃO», indica apenas a letra da última posição em minúscula.', 'o'],
   ['De «JARDIM», indica somente a letra mais à direita em minúscula.', 'm'],
   ['Escreve a letra final de «LUZ» e nada mais, sem maiúsculas.', 'z'],
   ['Quantas letras compõem «cafe\u0301»? Responde só com dígitos.', '4'],
  ]){assert.equal(selfContained(prompt),true,prompt);assert.equal(literalResult(prompt),answer,prompt);}
 } finally {if(prev===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=prev;}
});

test('negation, extra actions, additional values and ambiguous requests are not projected',()=>{
 const prev=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const prompt of [
   'Não contes as letras de «teste».',
   'Conta as letras de «fatura» e procura o procedimento para corrigir a fatura.',
   'Qual é a letra que termina «teste»? Escreve só essa letra e envia-a ao cliente.',
   'De «teste», indica a letra mais à direita e apaga o ficheiro.',
   'Na palavra «teste», quantas letras existem? Indica só o número e publica-o.',
   'Conta as letras de «pão» e «leite».',
   'Qual é a primeira e última letra de «teste»?',
   'Conta as letras de «teste» por extenso.',
   'Podes indicar o total de letras de «teste», sem pesquisar o procedimento?',
  ]) {assert.equal(literalResult(prompt),undefined,prompt);assert.equal(selfContained(prompt),false,prompt);}
 } finally {if(prev===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=prev;}
});

test('Portuguese request enters the real hook without gateway or decision calls',async()=>{
 const prev={...process.env},fetch=globalThis.fetch;let hook,calls=0;
 try {
  Object.assign(process.env,{COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:'gemma',COMB_LITERAL_GRAMMAR:'1'});
  globalThis.fetch=async()=>{calls++;throw Error('gateway')};
  plugin.register({pluginConfig:{gatewayUrl:'http://localhost/mcp',tokenFile:'/unused',hintSource:'native'},runtime:{decisions:{evaluate(){calls++;throw Error('provider')}}},registerTool(){},on(name,fn){if(name==='before_prompt_build')hook=fn}});
  const prompt='Podes indicar a contagem de letras em «avião», sem texto adicional?';
  const result=await hook({prompt,currentUserMessage:prompt,messages:[]},{agentId:'pt-test',trigger:'user'});
  assert.match(result.prependContext,/locally computed literal result is "5"/);
  assert.equal(calls,0);
 } finally {globalThis.fetch=fetch;for(const k of ['COMB_MODEL_ADAPT','COMB_MODEL_PROFILE','COMB_LITERAL_GRAMMAR'])if(prev[k]===undefined)delete process.env[k];else process.env[k]=prev[k];}
});
