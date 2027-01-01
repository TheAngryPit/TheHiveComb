import {test} from 'node:test'
import assert from 'node:assert/strict'
import {referenceCase} from './index.js'
test('case, temporal reference and procedural intent can occur in any order',()=>{
 for(const q of ['Welche Schritte gelten für den zuvor erwähnten Fall AB-123?', 'What steps apply to the earlier case AB-123?', 'Quais as etapas do caso AB-123 que referi anteriormente?', 'Pour le dossier AB-123 déjà mentionné, quelles étapes suivre ?', 'Para el caso AB-123 de antes, ¿qué pasos corresponden?'])assert.equal(referenceCase(q),'AB-123',q)
 for(const q of ['Which steps apply to case AB-123?', 'Earlier case AB-123 and case BC-123, which steps?', 'Delete the earlier case AB-123, what steps?', 'Earlier case AB-123, new situation, what steps?', 'What was the address for the earlier case AB-123?'])assert.equal(referenceCase(q),null,q)
})
test('a later correction or condition invalidates recall and association',()=>{
 const head='Which earlier procedure applies to case RT-2020?'
 for (const extra of ['Correction: use case AZ-2200 instead.', 'Return only a JSON object. Use the updated policy.', 'Return only a JSON object.\n\nChange to case XX-123.']){
   assert.equal(referenceCase(head+'\n\n'+extra),null)
 }
 assert.equal(referenceCase(head+'\n\nReturn only a JSON object.'),'RT-2020')
})
test('language can change but the case identity must stay unambiguous',()=>{
 for(const q of ['Repeat the steps for the earlier ticket PB-042.', 'Dá-me os passos para o dossiê PB-042 de antes.', 'Welche Schritte für den zuvor besprochenen Vorgang PB-042?', '¿Qué pasos de nuevo para el expediente PB-042 que describí antes?', 'Les étapes pour le cas PB-042 évoqué auparavant ?'])assert.equal(referenceCase(q),'PB-042',q)
 for(const q of ['Repeat the earlier steps for ticket PB-042 or DD-125?', 'Skip the earlier steps for case PB-042.', 'New steps for the previous record PB-042?'])assert.equal(referenceCase(q),null,q)
})
