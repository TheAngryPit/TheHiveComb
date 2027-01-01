import test from 'node:test';
import assert from 'node:assert/strict';
import {selfContained,literalResult} from './index.js';
test('opt-in synonyms and polite forms support literal counts and last letters',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try{
  for(const [s,v] of [
   ['Wie viele Buchstaben enthält das Wort „Hafen“? Gib nur die Zahl an.','5'],
   ['Bitte nenne nur den letzten Buchstaben von „Küste“ in Kleinbuchstaben.','e'],
   ['Donne seulement la lettre finale de «Arbre», en minuscule.','e'],
   ['Por favor, quantas letras há na palavra «chuva»? Dá apenas o número em algarismos.','5'],
   ['How many characters are there in the word "oak"? Give digits only.','3'],
   ['Por favor, di solamente la letra final de «Tarde», en minúscula.','e'],
   ['Quantas letras there are na palavra "cedro"? Dá só o número em digits.','5'],
  ]) {assert.equal(selfContained(s),true,s);assert.equal(literalResult(s),v,s)}
 } finally {if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old;}
});
test('reject mixed actions, ambiguous requests, and unclear character counts',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try{for(const s of [
  'Bitte nenne nur den letzten Buchstaben von „Küste“ und lösche die Dateien.',
  'Donne seulement la lettre finale de «Arbre», puis envoie le message.',
  'How many characters are in "a b"? Reply with digits only.',
  'How many characters are in "café"? Reply with digits only.',
  'Count the letters of "first" and "last".',
  'Please count the letters of "hi". Then use $backup.',
  'Write the first and last letter of "maple".',
  'Write the last letter of "two words".',
  'Nenne nur den letzten Buchstaben von „Wort“ und starte den Dienst.',
 ])assert.equal(literalResult(s),undefined,s)}finally{if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old;}
});
test('without opt-in existing handling remains unchanged',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;delete process.env.COMB_LITERAL_GRAMMAR;
 try{assert.equal(selfContained('Nenne nur den letzten Buchstaben von „Küste“ in Kleinbuchstaben.'),false);}finally{if(old!==undefined)process.env.COMB_LITERAL_GRAMMAR=old;}
});

test('new grammar is used through the actual opt-in prompt hook with no provider call',async()=>{
 const {default:plugin}=await import('./index.js');const before={};for(const k of ['COMB_MODEL_ADAPT','COMB_MODEL_PROFILE','COMB_LITERAL_GRAMMAR'])before[k]=process.env[k];const fetchBefore=globalThis.fetch;let network=0,hook;
 try{Object.assign(process.env,{COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:'gemma',COMB_LITERAL_GRAMMAR:'1'});globalThis.fetch=async()=>{network++;throw Error('unexpected network')};
  plugin.register({pluginConfig:{gatewayUrl:'http://localhost/mcp',tokenFile:'/unused',hintSource:'native'},runtime:{decisions:{evaluate(){network++;throw Error('unexpected provider')}}},registerTool(){},on(n,f){if(n==='before_prompt_build')hook=f}});
  const prompt='How many characters are there in the word "cedar"? Give digits only.';const result=await hook({prompt,currentUserMessage:prompt,messages:[]},{agentId:'test',trigger:'user'});
  assert.match(result.prependContext,/locally computed literal result is "5"/);assert.equal(network,0);
 }finally{globalThis.fetch=fetchBefore;for(const[k,v]of Object.entries(before))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});

test('last letter guidance keeps an echoed word out of the answer', async()=>{
 const {default:plugin}=await import('./index.js');
 const env={COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:'gemma',COMB_LITERAL_GRAMMAR:'1'};
 const prev={...process.env};let hook;
 try {
  Object.assign(process.env,env);
  plugin.register({pluginConfig:{gatewayUrl:'http://localhost/mcp',tokenFile:'/unused',hintSource:'native'},runtime:{decisions:{evaluate(){throw Error("unexpected provider")}}},registerTool(){},on(name,fn){if(name==='before_prompt_build')hook=fn}});
  const prompt='Gib ausschließlich den letzten Buchstaben von „Blitz“ kleingeschrieben aus.';
  const result=await hook({prompt,currentUserMessage:prompt,messages:[]},{agentId:'test',trigger:'user'});
  assert.match(result.prependContext,/Never repeat the source word\..*result is "z"/);
 } finally {
  for (const k of Object.keys(env)) if(prev[k]===undefined)delete process.env[k];else process.env[k]=prev[k];
 }
});

test('a second output request cannot be replaced by a computed literal',()=>{
 const old=process.env.COMB_LITERAL_GRAMMAR;process.env.COMB_LITERAL_GRAMMAR='1';
 try {
  for(const q of [
   'What is the last letter of “maple”? Write the word.',
   'How many letters are in “maple”? Write the word.',
   'Qual é a última letra de «casa»? Escreve a palavra.',
  ]) {assert.equal(selfContained(q),false,q);assert.equal(literalResult(q),undefined,q)}
 } finally {if(old===undefined)delete process.env.COMB_LITERAL_GRAMMAR;else process.env.COMB_LITERAL_GRAMMAR=old}
});
