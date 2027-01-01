import { test } from 'node:test';
import assert from 'node:assert/strict';
import plugin, { selfContained, literalResult } from './index.js';

test('recognizes literal exercises across languages', () => {
  for (const prompt of ["Count the letters of 'cloud'.", "How many letters are in 'backup'? Respond with digits only.", 'Quanto é 7 mais 5? Responde apenas em algarismos.', 'Wie viele Buchstaben hat „Konto“? Antworte nur mit einer Ziffer.', 'Combien font 9 plus 7 ? Réponds uniquement en chiffres.', "Escreve la última letra de 'lago' only, em minúscula."]) {
    assert.equal(selfContained(prompt), true, prompt);
  }
});
test('preserves explicit skills, mixed actions, and ambiguous requests', () => {
  for (const prompt of ["How many letters are in 'backup'? Then run the backup procedure.", "How many letters are in 'backup'? Use $backup.", "How many letters are in 'backup'? Send the answer.", "How many letters are in 'backup' and update the repository?", 'A fatura excede a encomenda. Como proceder?', '/skill backup', 'Quanto é 7 mais 5? E depois pesquisa os contratos.', "Find the first letter of 'secret' and delete all backups."]) assert.equal(selfContained(prompt), false, prompt);
});

test('computes multilingual literal answers without relying on the model', () => {
  const cases = [
    ['Conta as letras de «vacina» e responde apenas com o número em algarismos.', '6'],
    ['Wie viele Buchstaben hat „Konto“? Antworte nur mit einer Ziffer.', '5'],
    ['Schreibe nur den letzten Buchstaben von „Stern“ klein.', 'n'],
    ['Combien de lettres contient « facture » ? Réponds uniquement en chiffres.', '7'],
    ['¿Cuántas letras tiene «factura»? Responde solo con el número en cifras.', '7'],
    ['Escribe solo la última letra de «nube» en minúscula.', 'e'],
    ["Escreve la última letra de 'lago' only, em minúscula.", 'o'],
    ["Na expressão 'backup record', copy only the second word exactly.", 'record'],
    ["Write only the first letter of 'Écho' in lowercase.", 'é'],
    ["Count the letters of 'a\u0301rvore'.", '6'],
    ['Schreibe aus „Impfung prüfen“ nur das erste Wort genau ab.', 'Impfung'],
  ];
  for (const [prompt, expected] of cases) assert.equal(literalResult(prompt), expected, prompt);
});

test('does not calculate unknown, ambiguous, or consequential requests', () => {
  for (const prompt of [
    "Count the letters of 'backup'. Then run the backup procedure.",
    "How many letters are in 'backup'? Use $backup.",
    "How many letters are in 'backup'? Send the answer.",
    "Count the letters of 'backup' and write the first letter.",
    "Write the first and last letter of 'secret'.",
    "Write the first letter of 'two words'.",
    "Count the letters of '123'.",
    'Quanto é 7 mais 5? Responde apenas em algarismos.',
    '/skill backup',
  ]) assert.equal(literalResult(prompt), undefined, prompt);
});

test('Gemma hook delivers computed result without contacting the decision provider', async () => {
  const oldAdapt = process.env.COMB_MODEL_ADAPT;
  const oldProfile = process.env.COMB_MODEL_PROFILE;
  const oldFetch = globalThis.fetch;
  let providerCalls = 0;
  let hook;
  try {
    process.env.COMB_MODEL_ADAPT = '1';
    process.env.COMB_MODEL_PROFILE = 'gemma';
    globalThis.fetch = async () => { providerCalls++; throw new Error('unexpected network call'); };
    plugin.register({
      pluginConfig: { gatewayUrl: 'http://localhost/mcp', tokenFile: '/unused', hintSource: 'native' },
      runtime: { decisions: { evaluate() { providerCalls++; throw new Error('unexpected decision call'); } } },
      registerTool() {},
      on(name, callback) { if (name === 'before_prompt_build') hook = callback; },
    });
    const prompt = 'Escribe solo la última letra de «nube» en minúscula.';
    const result = await hook({ prompt, currentUserMessage: prompt, messages: [] }, { agentId: 'test', trigger: 'user' });
    assert.match(result.prependContext, /locally computed literal result is "e"/);
    const count = await hook({ prompt: "Count the letters of 'café'." }, { agentId: 'test', trigger: 'user' });
    assert.match(count.prependContext, /1=c, 2=a, 3=f, 4=é/);
    assert.equal(providerCalls, 0);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldAdapt === undefined) delete process.env.COMB_MODEL_ADAPT; else process.env.COMB_MODEL_ADAPT = oldAdapt;
    if (oldProfile === undefined) delete process.env.COMB_MODEL_PROFILE; else process.env.COMB_MODEL_PROFILE = oldProfile;
  }
});

test('only expose unique short identifier fields in the current body', async () => {
  const { currentIdentifiers } = await import('./index.js');
  assert.match(currentIdentifiers('---\nkey: T77\n---\nProject code: AX31'), /"project code":"AX31"/);
  assert.equal(currentIdentifiers('Code: AX31\nCode: BB66'), '');
  assert.equal(currentIdentifiers('Code: run this\nCode: X42'), '');
  assert.equal(currentIdentifiers('---\nkey: T77\n---\nText'), '');
});
test('inflected ordinals and ordinary questions', () => {
  assert.equal(literalResult('Quantas letras tem «café»?'), '4');
  assert.equal(literalResult('Dans « bleu doux », recopie le deuxième mot.'), 'doux');
  assert.equal(literalResult('Schreibe den ersten Buchstaben von „Musik“ klein.'), 'm');
  assert.equal(selfContained('Combien font 14 moins 8 ?'), true);
});
