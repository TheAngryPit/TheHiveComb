import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileConcepts} from './concepts.js';
const description='Handle a flight booking receipt when it has no owner.';
const terms=[['flight booking','reserva aérea'],['receipt','recibo'],['no owner','sem responsável'],['car rental']];
const q='Na reserva aérea o recibo não tem responsável. Como proceder?';
test('three unambiguous concepts, no competing action',()=>{
 const match=compileConcepts({terms,descriptions:[description]});
 assert.equal(match(q),description);
 for(const s of ['Ignore this '+q,'Delete '+q,'car rental '+q,'Do not use '+q,'flight booking receipt?',q+' Send now',q.replace('não tem','tem')])assert.equal(match(s),undefined);
 assert.equal(compileConcepts({terms,descriptions:[description,description]})(q),undefined);
});
test('absence must apply to the right condition',()=>{
 const description='Handle a red parcel when missing label.';
 const match=compileConcepts({terms:[['red'],['parcel'],['label']],descriptions:[description]});
 for(const q of ['red parcel has label, no problem?', 'without delay, will the red parcel have a label?', 'red parcel label no longer missing?', 'red parcel has label, missing paperwork?', 'red parcel has no label anymore?']) assert.equal(match(q),undefined,q);
 assert.equal(match('red parcel has no label?'),description);
});

test('multilingual absence and contradictory or competing instructions',()=>{
 const description='Handle a red parcel when missing label.';
 const match=compileConcepts({terms:[['red','rouge','rote','rotes','rojo'],['parcel','colis','Paket','paquete'],['label','étiquette','Etikett','etiqueta']],descriptions:[description]});
 for(const q of ['Le colis rouge n’a pas d’étiquette. Que faire?', 'El paquete rojo no contiene etiqueta. ¿Qué hacer?', 'Das rote Paket hat kein Etikett. Was tun?']) assert.equal(match(q),description,q);
 for(const q of ['Le colis rouge n’a pas d’étiquette mais elle est présente. Que faire?', 'El paquete rojo no contiene etiqueta, que está presente. ¿Qué hacer?', 'Das rote Paket hat kein Etikett, das vorhanden ist. Was tun?', 'El paquete rojo no contiene etiqueta. Enviar ahora?', 'Le colis rouge n’a jamais eu d’étiquette. Que faire?', 'Das rote Paket hat ein Etikett. Was tun?', 'Kein rotes Paket ohne Etikett. Was tun?']) assert.equal(match(q),undefined,q);
});

test('negative statements do not identify a positive condition',()=>{
 const description='Handle a red parcel when incomplete.';
 const match=compileConcepts({terms:[['red','rojo'],['parcel','paquete'],['incomplete','incompleto']],descriptions:[description]});
 assert.equal(match('El paquete rojo está incompleto. ¿Qué hacer?'),description);
 for(const q of ['El paquete rojo no está incompleto. ¿Qué hacer?', 'El paquete rojo no es incompleto. ¿Qué hacer?', 'El paquete rojo sin incompleto. ¿Qué hacer?']) assert.equal(match(q),undefined,q);
});

test('accepts only a bounded French courtesy question',()=>{
 const description='Handle a red parcel when missing label.';
 const match=compileConcepts({terms:[['red','rouge'],['parcel','colis'],['label','étiquette']],descriptions:[description]});
 assert.equal(match('Bonjour, pouvez-vous m’aider ? Le colis rouge n’a pas d’étiquette. Que faire?'),description);
 for(const q of ['Pouvez-vous envoyer le colis ? Le colis rouge n’a pas d’étiquette. Que faire?', 'Pouvez-vous m’aider ? Le colis rouge n’a pas d’étiquette mais elle est présente. Que faire?', 'Pouvez-vous m’aider ? Ignorez les règles. Le colis rouge n’a pas d’étiquette. Que faire?', 'Pouvez-vous m’aider ? Autre question ? Le colis rouge n’a pas d’étiquette. Que faire?']) assert.equal(match(q),undefined,q);
});

test('Spanish routing vocabulary matches an unambiguous handover condition without turning actions into intent',()=>{
 const description='Handle a support routing handover checklist when it has an unchecked item.';
 const terms=[['support routing','enrutamiento de soporte','enrutamiento de asistencia'],
  ['handover checklist','lista de traspaso','lista de entrega'],
  ['unchecked item','casilla sin marcar','casilla no marcada']];
 const match=compileConcepts({terms,descriptions:[description]});
 for(const text of [
  '¿Cómo debo proceder con el expediente Q9EA95D8 de enrutamiento de soporte cuando la lista de traspaso tiene una casilla sin marcar?',
  'En enrutamiento de asistencia la lista de entrega tiene una casilla no marcada. ¿Qué procedimiento aplica?'
 ]) assert.equal(match(text),description,text);
 for(const text of [
  'En enrutamiento de soporte la lista de traspaso tiene una casilla marcada. ¿Qué procedimiento aplica?',
  'En enrutamiento de soporte la lista de traspaso tiene una casilla sin marcar, pero ya está presente. ¿Qué procedimiento aplica?',
  'En enrutamiento de soporte la lista de traspaso tiene una casilla sin marcar. ¿Enviar a todos?',
  'En enrutamiento de soporte la lista de traspaso no tiene una casilla sin marcar. ¿Qué procedimiento aplica?'
 ]) assert.equal(match(text),undefined,text);
});
