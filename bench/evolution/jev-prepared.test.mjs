import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare } from '../jev-router/prepared.mjs';
import { lookupTerms } from '../jev-router/pt-terms.mjs';

const skill = {name:'guide',full:'Guide to projects. Not for editing.',category:'other'};
test('revision mismatch and duplicate names fail closed',()=>{
  const ready=prepare([skill],'r1');
  assert.throws(()=>ready('hello','r2'),/View changed/);
  assert.throws(()=>prepare([skill,skill],'r1'),/Ambiguous skill name/);
  assert.throws(()=>prepare([], 'r1'));
});
test('local hints leave final request, options and exclusions intact',()=>{
  const ready=prepare([skill],'r1','pt');
  const prompt='Revisão do projeto? Afinal, cancela.';
  assert.notEqual(lookupTerms(prompt),prompt);
  const {state}=JSON.parse(ready(prompt,'r1'));
  assert.equal(state.request,prompt);
  assert.deepEqual(Object.keys(state.skills),['guide']);
  assert.equal(state.skills.guide.not_for,'editing.');
  assert.equal(JSON.parse(ready('','r1')).state.request,'');
});
