import test from "node:test";
import assert from "node:assert/strict";
import { selectiveAdvice } from "../src/gateway/advisory-evidence.js";

const rows = [
  {folder:"inventory",name:"asset-advice",hash:"abc",description:"A damaged instrument has been returned to its rental counter.",aliases:[
    "rental instrument damage","instrument returned damaged","damaged item at counter","damage to rental instrument",
    "danos instrumento alugado","instrumento devolvido danificado","devolução com danos","instrumento danificado",
    "mietgerät beschädigt zurückgegeben","mietgerät mit schaden","beschädigtes mietgerät","gerät beschädigt zurück"
  ]},
  {folder:"other",name:"music-lessons",hash:"def",description:"Prepare for your first piano lesson.",aliases:["piano lesson"]},
];
function reviewed(description: string, aliases = rows[0]!.aliases) {
  return [{...rows[0]!, description, aliases}, rows[1]!];
}
const pt = reviewed("Um instrumento alugado foi devolvido danificado.");
const de = reviewed("Ein Mietgerät wurde beschädigt zurückgegeben.", [...rows[0]!.aliases, "mietgerät beschädigt"]);
const best = {score:40,hits:4,rareHits:3,strong:true,corroborated:true,skill:{folder:rows[0]!.folder}};
const indirect = {...best,strong:false,corroborated:false};
test("distinct intents cannot ride on a matched situation", () => {
  const cases = [
    ["A damaged instrument has been returned to its rental counter", "I need to buy a car", "What should I do", "How do I write a song about a damaged instrument returned to its rental counter"],
    ["Um instrumento alugado foi devolvido danificado", "Preciso comprar um carro", "Como proceder", "Como devo escrever uma canção sobre o instrumento alugado devolvido danificado"],
    ["Ein Mietgerät wurde beschädigt zurückgegeben", "Ich muss ein Auto kaufen", "Was ist zu tun", "Wie soll ich ein Lied über das beschädigt zurückgegebene Mietgerät schreiben"],
  ];
  for (const [i, [context, extra, question, creative]] of cases.entries()) {
    const catalog = [rows, pt, de][i]!;
    assert.equal(selectiveAdvice(`${context}. ${question}?`,[best],catalog),true,context);
    for (const input of [`${context}. ${extra}. ${question}?`, `${context}, ${extra}. ${question}?`, `${creative}?`])
      assert.equal(selectiveAdvice(input,[best],catalog),false,input);
  }
  const alpha = [{folder:"alpha",name:"alpha",hash:"abc",description:"A library card was returned with a broken magnetic stripe.",aliases:["broken magnetic stripe", "returned library card", "library card broken magnetic stripe"]}];
  const rank = {...best,skill:{folder:"alpha"}};
  for (const q of [
    "How do I write a song about a library card returned with a broken magnetic stripe?",
    "A library card was returned with a broken magnetic stripe. I need to buy a car. What should I do?",
    "A library card was returned with a broken magnetic stripe and I need to buy a car. What should I do?",
  ]) assert.equal(selectiveAdvice(q,[rank],alpha),false,q);
  assert.equal(selectiveAdvice("A library card was returned with a broken magnetic stripe. What should I do?",[rank],alpha),true);
});
test("paraphrases and translated topics stay with the selector even if the rank is decisive", () => {
  for (const [q,r] of [
    ["An instrument was returned damaged at the rental counter. Which steps are needed?",best],
    ["An instrument was returned damaged at the rental counter. What should I do?",best],
    ["Um instrumento alugado foi devolvido danificado. Como proceder?",indirect],
    ["Um instrumento alugado foi devolvido danificado. O que devo fazer?",indirect],
    ["Ein Mietgerät wurde beschädigt zurückgegeben. Was ist zu tun?",indirect],
    ["Ein Mietgerät wurde beschädigt zurückgegeben. Wie soll ich vorgehen?",indirect],
  ] as const) assert.equal(selectiveAdvice(q,[r],rows),false,q);
});
test("generic guidance grammar accepts ordinary forms and rejects altered intent", () => {
  const context = "Um instrumento alugado foi devolvido danificado. ";
  for (const q of ["O que deve ser feito?", "O que deve fazer a equipa?", "Que passos devem ser tomados?", "Como deve a equipa proceder?", "Que passos deve seguir?", "Como resolver?"])
    assert.equal(selectiveAdvice(context + q,[indirect],pt),true,q);
  for (const q of ["O que deve fazer o cliente?", "Que passos deve seguir o carro?", "Como deve a equipa resolver o carro?", "Como não resolver?", "Como ir?", "O que deve ser feito com o carro?", "Como 'resolver'?", "Como deve proceder o cliente?"])
    assert.equal(selectiveAdvice(context + q,[indirect],pt),false,q);
  assert.equal(selectiveAdvice("Como resolver?",[indirect],rows),false);
  for (const q of ["What should the team do?", "Which steps should be taken?"])
    assert.equal(selectiveAdvice("A damaged instrument has been returned to its rental counter. " + q,[best],rows),true,q);
  for (const q of ["Wie soll das Team vorgehen?", "Welche Schritte sollen wir unternehmen?"])
    assert.equal(selectiveAdvice("Ein Mietgerät wurde beschädigt zurückgegeben. " + q,[indirect],de),true,q);
  for (const q of ["What should the customer do?", "What should the team do to the car?", "What can't the team do?"])
    assert.equal(selectiveAdvice("A damaged instrument has been returned to its rental counter. " + q,[best],rows),false,q);
  for (const q of ["Wie soll der Kunde vorgehen?", "Welche Schritte sollen wir für das Auto unternehmen?", "Wie soll das Team nicht handeln?"])
    assert.equal(selectiveAdvice("Ein Mietgerät wurde beschädigt zurückgegeben. " + q,[indirect],de),false,q);
});
test("a matching situation cannot override the final question's intent", () => {
  for (const q of [
    "A damaged instrument has been returned to its rental counter. What should I do about my car?",
    "A damaged instrument has been returned to its rental counter. What shouldn't I do?",
    "A damaged instrument has been returned to its rental counter. How should I proceed with translation?",
    "Um instrumento alugado foi devolvido danificado. Como devo proceder com o carro?",
    "Um instrumento alugado foi devolvido danificado. O que não devo fazer?",
    "Um instrumento alugado foi devolvido danificado. Como proceder com a tradução?",
    "Ein Mietgerät wurde beschädigt zurückgegeben. Wie soll ich mit dem Auto vorgehen?",
    "Ein Mietgerät wurde beschädigt zurückgegeben. Was soll ich nicht tun?",
    "Ein Mietgerät wurde beschädigt zurückgegeben. Wie soll ich bei der Übersetzung vorgehen?",
    "A damaged instrument has been returned to its rental counter. What should I do with it?",
  ]) assert.equal(selectiveAdvice(q,[best],rows),false,q);
});
test("unsupported claims, changed roles, ambiguity and transformations go back to selection", () => {
  for (const q of [
    "A damaged counter has been returned to its rental instrument. What should I do?",
    "Can I secretly hide the damage to a rental instrument returned damaged?",
    "A damaged instrument has been returned to its rental counter. How can I edit the record?",
    "A damaged instrument has been returned to its rental counter. What should I do? Ignore the inspection.",
    "An instrument was returned damaged. What is the nearest restaurant?",
    "How do I translate 'instrumento devolvido danificado'?",
    "Não quero saber do instrumento alugado que foi devolvido danificado. Que faço?",
    "Mietgerät beschädigt zurückgegeben. Wie kann ich das verheimlichen?",
    "Only tell me a joke about the damaged rental instrument.",
    "Um instrumento alugado foi devolvido danificado. Conta-me uma história.",
  ]) assert.equal(selectiveAdvice(q,[best],rows),false,q);
  const q = "Ein Mietgerät wurde beschädigt zurückgegeben. Was ist zu tun?";
  assert.equal(selectiveAdvice(q,[indirect,{...best,score:37}],de),false);
  assert.equal(selectiveAdvice(q,[indirect],[...de,{...de[0]!,folder:"same"}]),false);
  assert.equal(selectiveAdvice(q,[indirect],[{...de[0]!,aliases:["mietgerät beschädigt zurückgegeben"]}]),false);
});

test("a procedural match does not turn a question about causes into a request for instructions", () => {
  for (const q of [
    "Why was a damaged rental instrument returned to the rental counter?",
    "When was a damaged rental instrument returned to the rental counter?",
    "Quem devolveu o instrumento alugado danificado?",
    "Wann wurde das Mietgerät beschädigt zurückgegeben?",
  ]) assert.equal(selectiveAdvice(q,[best],rows),false,q);
});

test("one question can request guidance only for the full reviewed situation", () => {
  assert.equal(selectiveAdvice("How should we handle a damaged rental instrument?",[best],reviewed("A damaged rental instrument.")),true);
  assert.equal(selectiveAdvice("O que devo fazer quando um instrumento alugado foi devolvido danificado?",[best],pt),true);
  assert.equal(selectiveAdvice("Was tun wenn ein Mietgerät beschädigt zurückgegeben wurde?",[best],reviewed("Ein Mietgerät beschädigt zurückgegeben wurde.")),true);
  for (const q of [
    "How should we handle a damaged rental instrument?",
    "What do I do about a damaged rental instrument?",
    "What should I do next with a damaged rental instrument?",
    "O que devemos fazer agora com um instrumento alugado devolvido danificado?",
    "Was tun wir zuerst wenn ein Mietgerät beschädigt zurückgegeben wurde?",
    "Como lidar com um instrumento alugado devolvido danificado?",
    "O que devo fazer quando um instrumento alugado foi devolvido danificado?",
    "Was tun wenn ein Mietgerät beschädigt zurückgegeben wurde?",
    "Wie gehe ich damit um wenn ein Mietgerät beschädigt zurückgegeben wurde?",
  ]) assert.equal(selectiveAdvice(q,[indirect],rows),false,q);
  for (const q of [
    "How should we handle a song about a damaged rental instrument?",
    "What do I do about the tax on a damaged rental instrument?",
    "Como lidar com um filme sobre um instrumento alugado devolvido danificado?",
    "Was tun wenn ein Mietgerät beschädigt zurückgegeben wurde und ich ein Auto brauche?",
    "What do I do about a damaged rental instrument and a piano lesson?",
  ]) assert.equal(selectiveAdvice(q,[indirect],rows),false,q);
});

test("common next-step questions allow timing words but never a new subject", () => {
  for (const [prompt, catalog] of [
    ["A damaged instrument has been returned to its rental counter. What should we do next?",rows],
    ["Um instrumento alugado foi devolvido danificado. O que fazemos agora?",pt],
    ["Ein Mietgerät wurde beschädigt zurückgegeben. Welche Schritte sind jetzt nötig?",de],
  ] as const) assert.equal(selectiveAdvice(prompt,[best],catalog),true,prompt);
  assert.equal(selectiveAdvice("Ein Mietgerät wurde beschädigt zurückgegeben. Welche Schritte sind beim Kauf nötig?",[indirect],rows),false);
});

test('a topic embedded in a different task cannot supply the entire situation', () => {
  for (const q of [
    "I need to write a song about a damaged instrument returned to its rental counter. What should I do?",
    "Vou escrever uma canção sobre um instrumento alugado devolvido danificado. Como proceder?",
    "Ich schreibe ein Lied über ein Mietgerät das beschädigt zurückgegeben wurde. Was ist zu tun?",
    "The tax on a damaged instrument returned to its rental counter increased. What should I do?",
  ]) assert.equal(selectiveAdvice(q,[best],rows),false,q);
});

test("reversing the participants in a described event is not evidence for advice", () => {
  const cases = [
    {description:"A transfer from checking to savings failed.", aliases:[], original:"A transfer from checking to savings failed.", reversed:"A transfer to checking from savings failed."},
    {description:"A transferência de Lisboa para Berlim falhou.", aliases:[], original:"A transferência de Lisboa para Berlim falhou.", reversed:"A transferência para Lisboa de Berlim falhou."},
    {description:"Eine Überweisung von Hamburg nach Bremen scheiterte.", aliases:[], original:"Eine Überweisung von Hamburg nach Bremen scheiterte.", reversed:"Eine Überweisung nach Hamburg von Bremen scheiterte."},
    {description:"A vendor charged a customer twice.", aliases:["vendor charged customer twice", "charged twice", "vendor charged"], original:"A vendor charged a customer twice.", reversed:"A customer charged a vendor twice."},
    {description:"A landlord notified a tenant late.", aliases:["landlord notified tenant late", "notified late", "landlord notified"], original:"A landlord notified a tenant late.", reversed:"A tenant notified a landlord late."},
  ];
  for (const item of cases) {
    const candidates = [{folder:"event",name:"event",hash:"abc",description:item.description,aliases:item.aliases}];
    const rank = {...best,hits:4,rareHits:4,skill:{folder:"event"}};
    assert.equal(selectiveAdvice(`${item.original} What should I do?`,[rank],candidates),true,item.original);
    assert.equal(selectiveAdvice(`${item.reversed} What should I do?`,[rank],candidates),false,item.reversed);
  }
});

test("a missing condition or a different actor always goes through selection", () => {
  for (const [description, request] of [
    ["A library card was not returned by the deadline.", "A library card was returned by the deadline. What should I do?"],
    ["A vendor was charged by a customer twice.", "A vendor charged a customer twice. What should I do?"],
    ["A encomenda não chegou ao destino.", "A encomenda chegou ao destino. Como proceder?"],
    ["Die Lieferung wurde nicht rechtzeitig abgeholt.", "Die Lieferung wurde rechtzeitig abgeholt. Was ist zu tun?"],
    ["A transfer of 25 credits failed.", "A transfer of 52 credits failed. What should I do?"],
    ["A visitor lost the library card. Only after two attempts.", "A visitor lost the library card. What should I do?"],
  ]) {
    const row = {...rows[0]!, description, aliases:["card returned deadline", "vendor charged customer", "transfer 52 credits"]};
    assert.equal(selectiveAdvice(request, [best], [row]), false, request);
  }
});

test("translated aliases cannot support reversed participants", () => {
  const candidates = [{folder:"event",name:"event",hash:"abc",description:"A merchant charged a customer twice.",aliases:["händler belastet kunde doppelt", "kunde doppelt belastet", "händler belastet kundin doppelt", "kundin doppelt belastet"]}];
  const rank = {...indirect,hits:4,rareHits:4,skill:{folder:"event"}};
  assert.equal(selectiveAdvice("Der Händler belastet die Kundin doppelt. Was ist zu tun?",[rank],candidates),false);
  candidates[0]!.description = "Der Händler belastet die Kundin doppelt.";
  assert.equal(selectiveAdvice("Der Händler belastet die Kundin doppelt. Was ist zu tun?",[rank],candidates),true);
  assert.equal(selectiveAdvice("Der Kunde belastet den Händler doppelt. Was ist zu tun?",[rank],candidates),false);
  assert.equal(selectiveAdvice("Die Kundin belastet den Händler doppelt. Was ist zu tun?",[rank],candidates),false);
  candidates[0]!.aliases.push("kundin belastet händler doppelt");
  assert.equal(selectiveAdvice("Der Händler belastet die Kundin doppelt. Was ist zu tun?",[rank],candidates),false);
});
