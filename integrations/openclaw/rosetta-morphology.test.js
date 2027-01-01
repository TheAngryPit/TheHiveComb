import test from 'node:test';
import assert from 'node:assert/strict';
import {compileMap,jsonOnly} from './hint.js';

const map=compileMap([
 ['refrigerated','gekühlt'],['vaccine','Impfstoff'],['no contact','Kontakt fehlt'],
 ['month december','12'],['warehouse','Lager'],['backup','Sicherung']
]);

test('adds conservative morphological and reordered missing-condition terms',()=>{
 const s=map.discoveryTerms('Der ersten Anfrage zur Annahme gekühlter Impfstoffe fehlt ein Kontakt.');
 assert.match(s,/\brefrigerated\b/);
 assert.match(s,/\bvaccine\b/);
 assert.match(s,/\bno contact\b/);
});
test('does not turn negation, unrelated suffixes or transport metadata into a match',()=>{
 assert(!map.discoveryTerms('Kontakt fehlt nicht.').includes('no contact'));
 assert(!map.discoveryTerms('Kontakt und fehlt jeweils in verschiedenen Sätzen.').includes('no contact'));
 assert(!map.discoveryTerms('Die Lagerung war gut.').includes('warehouse'));
 assert(!map.discoveryTerms('[Wed 2026-12-30 00:04 GMT+0] Bitte prüfe etwas.').includes('month december'));
 assert(map.discoveryTerms('Bitte prüfe Position 12.') .includes('month december'));
 assert(!map.discoveryTerms('Sicherung ohne Lager.').includes('no contact'));
 assert.equal(map.discoveryTerms('[Wed 2026-12-30 00:04 GMT+0] /gekühlt'), '');
 assert(!map.discoveryTerms('Kontakt ist gut. Der Bericht fehlt.').includes('no contact'));
 assert(!map.discoveryTerms('Der Kontakt fehlt nie.').includes('no contact'));
});

test('preserves a user date after one transport prefix and rejects unrelated derivations',()=>{
 const stamp='[Wed 2026-12-30 00:04 GMT+0] ';
 assert(map.discoveryTerms(stamp+stamp+'test').includes('month december'));
 assert(!map.discoveryTerms('Wir lagern Kartons.').includes('warehouse'));
 assert.equal(compileMap([['work','Arbeit']]).discoveryTerms('Die Arbeiter ruhen.'),'');
});
test('explicit formatting and negation take priority over JSON normalization',()=>{
 for(const s of ['Please do not output only JSON.', 'Do not provide only JSON.', 'Return only JSON in a Markdown code fence.', 'Return only JSON inside a code block.']) assert.equal(jsonOnly(s),false,s);
 assert.equal(jsonOnly('Return only JSON.'),true);
});
test('a plural phrase must still match both nouns and modifiers',()=>{
 const map=compileMap([['public meeting','réunion publique']]);
 assert.equal(map.discoveryTerms('Les réunions publiques.'),'public meeting');
 assert.equal(map.discoveryTerms('Les réunions privées.'),'');
});
test('French plural articles retain the qualified noun',()=>{
 const map=compileMap([['document review',"révision de l’article"]]);
 assert.equal(map.discoveryTerms('Révision des articles.'),'document review');
 assert.equal(map.discoveryTerms('Révision des horaires.'),'');
});

test('section-scoped JSON does not suppress other requested prose', () => {
 for (const request of [
  'Summarize the decision in plain English, then return only JSON for the audit section.',
  'Explain the outcome. Return only JSON for the audit section.',
  'Return only JSON for the audit section.',
 ]) assert.equal(jsonOnly(request),false,request);
 assert.equal(jsonOnly('Summarize the decision in a JSON object. Return only JSON.'),true);
});

test('JSON schemas do not add aliases or override a later task',()=>{
 const map=compileMap([['delivery','livraison']]);
 assert.equal(jsonOnly('Return only JSON, then explain how you chose the procedure.'),false);
 assert.equal(map.discoveryTerms('Review the invoice.\n\nReturn only JSON with fields: "livraison" (the reference code).'),'');
 assert.equal(map.discoveryTerms('Review the invoice.\n\nReturn only JSON with fields: "code". La livraison est bloquée.'),'delivery');
});
