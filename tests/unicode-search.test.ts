import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { OwnerVault } from '../src/vault/skills.js';

const root = 'tests/fixtures/unicode-search';

test('search treats canonically equivalent accents alike without matching unrelated words', async () => {
  const vault = new OwnerVault(root);
  await vault.refresh();
  const names = (query: string) => vault.search(query, 10).candidates.map(candidate => candidate.name);
  assert.deepEqual(names('ação'), ['acao']);
  assert.deepEqual(names('ac\u0327a\u0303o'), ['acao']);
  assert.equal(vault.search('ação', 10).candidates[0]?.score, vault.search('ac\u0327a\u0303o', 10).candidates[0]?.score);
  assert.deepEqual(names('acao'), ['acao']);
  assert.deepEqual(names('maçã'), ['acao']);
  assert.deepEqual(names('maca'), []);
  assert.deepEqual(names('laufend'), ['acao']);
  assert.deepEqual(names('understand'), []);
  assert.deepEqual(names('montanha'), []);
});

test('search finds inflected and compound terms, and never broadens the view', async () => {
  const vault = new OwnerVault(root);
  await vault.refresh();
  const names = (query: string) => vault.search(query, 10).candidates.map(candidate => candidate.name);
  for (const q of ['Sitzungsprotokolle', 'Lieferverträge', 'Liefervertrage', 'Vertragsprotokolle', 'Digitalisierung', 'Archivierungsplaner', 'revisao', 'orcamentos', 'Die Archivierung der Verträge']) {
    assert.deepEqual(names(q), ['records'], q);
    assert.deepEqual(vault.search(q, 10, s => s.name !== 'records').candidates, []);
  }
  assert.deepEqual(names('die Hauptstadt von Portugal'), []);
  assert.deepEqual(names('server'), ['operation']);
  assert.deepEqual(names('stand'), ['stand']);
});

test('multiword queries retain explicit acronyms shared with German and Portuguese function words', async () => {
  const vault = new OwnerVault(root);
  await vault.refresh();
  for (const q of ['DOS troubleshooting', 'COM object', 'com object', 'dos troubleshooting']) {
    assert.deepEqual(vault.search(q, 10).candidates.map(c => c.name), ['licenses'], q);
  }
  assert.deepEqual(vault.search('com server', 10).candidates.map(c => c.name), ['operation', 'licenses']);
  assert.deepEqual(vault.search('com server', 10, s => s.name !== 'licenses').candidates.map(c => c.name), ['operation']);
  for (const q of ['MIT licensing', 'mit licensing']) {
    assert.deepEqual(vault.search(q, 10).candidates.map(c => c.name), ['mit-lab', 'licenses'], q);
  }
  for (const q of ['mit Archivierung', 'com orçamentos', 'dos contratos']) {
    const hits = vault.search(q, 10).candidates;
    assert.equal(hits[0]?.name, 'records', q);
    assert.ok(hits[0]!.score > hits[1]!.score, q);
  }
});

test('search preserves literal terms that also serve as articles in another language', async () => {
  const vault = new OwnerVault(root);
  await vault.refresh();
  assert.ok(vault.search('die inspection', 10).candidates.some(c => c.name === 'semiconductor'));
});

test('a short shared suffix alone cannot surface an unrelated script', async () => {
  const vault = new OwnerVault(root);
  await vault.refresh();
  assert.deepEqual(vault.search('javascript', 10).candidates, []);
});
