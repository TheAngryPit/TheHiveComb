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

test('search recovers the complete joined name only on a visible miss', async () => {
  const vault = new OwnerVault('tests/fixtures/joined-search');
  await vault.refresh();
  const query = 'App-Absturz beim Speichern Fehlertriage Kundenmeldung erster Diagnoseschritt';
  const names = (text: string) => vault.search(text, 10).candidates.map(c => c.name);
  assert.deepEqual(names(query), ['fehler-triage']);
  assert.deepEqual(names('ClientBrief'), ['client-brief']);
  assert.deepEqual(vault.search(query, 10, s => s.name !== 'fehler-triage').candidates, []);
  assert.equal(vault.search('Fehlertriage', 0).remaining, 1);
  assert.deepEqual(names('Fehlertriage rollout'), ['release']);
  const restricted = vault.search('Fehlertriage rollout', 10, s => s.name !== 'release');
  assert.deepEqual(restricted.candidates.map(c => c.name), ['fehler-triage']);
  assert.deepEqual(names('Fehlerrechnung mathematische Statistik'), []);
  assert.deepEqual(names('Fehlertriag'), []);
  assert.deepEqual(names('triagefehler'), []);
  assert.deepEqual(names('briefclient'), []);
  assert.ok('closest' in vault.byName('fehlertriage'));
});

test('a German function word cannot alone admit an unrelated result in a longer query', async () => {
  const vault = new OwnerVault('tests/fixtures/function-word-search');
  await vault.refresh();
  const names = (query: string) => vault.search(query, 10).candidates.map(c => c.name);
  assert.deepEqual(names('Fehlerdiagnose Vorgehen Software-Absturz Schritt für Schritt'), ['fehler-triage']);
  assert.deepEqual(names('Bug für Diagnose'), ['fehler-triage', 'unrelated']);
  assert.deepEqual(names('Bug Schritt für Schritt'), ['fehler-triage']);
  assert.deepEqual(names('Fehlerrechnung mathematische Statistik'), []);
  for (const query of ['Fehlerdiagnose für App', 'Fehlertriage für Kunden']) {
    assert.deepEqual(names(query), ['fehler-triage'], query);
    assert.deepEqual(vault.search(query, 10, s => s.name !== 'fehler-triage').candidates.map(c => c.name), ['unrelated'], query);
  }
});

test('German action compounds recover only related visible entries on a lexical miss', async () => {
  const vault = new OwnerVault('tests/fixtures/function-word-search');
  await vault.refresh();
  const names = (query: string) => vault.search(query, 10).candidates.map(c => c.name);
  for (const query of [
    'crash speichern Fehlerdiagnose app crash save diagnosis',
    'Fehleranalyse',
    'Fehlerbehebung',
  ]) {
    assert.deepEqual(names(query), ['fehler-triage'], query);
    assert.deepEqual(vault.search(query, 10, s => s.name !== 'fehler-triage').candidates, [], query);
  }
  for (const query of [
    'Fehlerrechnung mathematische Statistik',
    'Fehlerfunktion Gaußsche Verteilung',
    'Fehlerkultur Unterricht',
  ]) {
    assert.deepEqual(names(query), [], query);
  }
  assert.deepEqual(names('Fehlerdiagnose releases'), ['unrelated']);
});

test('German compound recovery requires evidence in the same entry', async () => {
  const vault = new OwnerVault('tests/fixtures/compound-search');
  await vault.refresh();
  const names = (query: string) => vault.search(query, 10).candidates.map(c => c.name);
  assert.deepEqual(names('Serverdiagnose'), ['server-wartung']);
  assert.deepEqual(names('Serverdiagnose Software'), []);
  assert.deepEqual(names('Dienstreisen Amsterdam'), []);
  assert.deepEqual(names('Sensoranalyse'), []);
});

test('German action compounds respect the surrounding context', async () => {
  const vault = new OwnerVault('tests/fixtures/function-word-search');
  await vault.refresh();
  const names = (query: string) => vault.search(query, 10).candidates.map(c => c.name);
  for (const query of [
    'Fehleranalyse mathematische Statistik',
    'Fehlerdiagnose Rechtschreibunterricht',
    'Fehleranalyse Laborwerte',
    'Fehlerdiagnose Mechanik',
    'Fehlerbehebung Orthografie',
    'Fehleranalyse Flugzeug Absturz',
    'Fehlerdiagnose Börse Crash',
  ]) {
    assert.deepEqual(names(query), [], query);
  }
  for (const query of [
    'Fehleranalyse App Absturz',
    'Fehleranalyse Bugdiagnose Absturz Troubleshooting',
    'Fehlerdiagnose App stürzt beim Speichern ab',
  ]) {
    assert.deepEqual(names(query), ['fehler-triage'], query);
  }
});

test('ambiguous words in skill names leave compound recovery available unless explicitly capitalized', async () => {
  const vault = new OwnerVault('tests/fixtures/function-word-search');
  await vault.refresh();
  for (const query of ['Fehlertriage mit Kunden', 'Fehlerdiagnose mit App', 'Fehlertriage mit dem Kunden']) {
    assert.deepEqual(vault.search(query, 10).candidates.map(c => c.name), ['fehler-triage'], query);
    assert.deepEqual(vault.search(query, 10, s => s.name !== 'fehler-triage').candidates.map(c => c.name), ['mit-lab'], query);
    assert.deepEqual(vault.search(query.replace('mit', 'MIT'), 10).candidates.map(c => c.name), ['mit-lab'], query);
  }
});

test('a complete joined name outranks partial compounds but keeps direct lexical matches first', async () => {
  const vault = new OwnerVault('tests/fixtures/joined-search');
  await vault.refresh();
  assert.equal(vault.search('releasenotes', 1).candidates[0]?.name, 'release-notes');
  assert.equal(vault.search('releasenotes', 1, s => s.name !== 'release-notes').candidates[0]?.name, 'release');
  assert.equal(vault.search('releasenotes rollout', 1).candidates[0]?.name, 'release');
});

test('a generic action suffix alone cannot select an unrelated procedure', async () => {
  const vault = new OwnerVault('tests/fixtures/joined-search');
  await vault.refresh();
  for (const action of ['diagnose', 'analyse', 'behebung']) {
    const query = 'Fehler' + action + ' App Absturz';
    assert.deepEqual(vault.search(query, 10).candidates.map(c => c.name), ['fehler-triage'], query);
    assert.deepEqual(vault.search(query, 10, s => s.name !== 'fehler-triage').candidates, [], query);
    assert.deepEqual(vault.search(action, 10).candidates.map(c => c.name), ['labor'], action);
  }
  assert.deepEqual(vault.search('Fehleranalyse Laborwerte', 10).candidates.map(c => c.name), ['labor']);
});
