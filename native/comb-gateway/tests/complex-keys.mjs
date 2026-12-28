import {createFixture} from "./fixture.mjs";
import {compareFrontmatter} from "./compare-frontmatter.mjs";

using f=createFixture();
const shadows="a: &x \"猫\"\nb: *x\nc: &x 'it''s'\nd: *x\n";
const cases=[
  ['shadow-single',shadows+'v: {["犬"]: ok}\n? [a, b]'],
  ['shadow-styles',shadows+"? [猫, '猫', \"猫\"]"],
  ['reversed','? [a, b]\n: entry\n'+shadows+'? ["犬"]'],
  ['alias-counters',shadows+'extra: [*x, *x, *x]\n? ["犬"]'],
  ['scalar-alias','z: &x ordinary\n? *x'],
  ['alias-after','? [a, b]\n: ok\n'+shadows+'? [one, # detail\n   two]'],
  ['alias-before',shadows+'? [z, # comment\n   a]\n: ok\n? [dog]'],
  ['sibling','? [&q a, *q]'],
  ['key-alias','z: &x [a, b]\n? *x'],
  ['shadow-sibling',shadows+'? [&q a, *q]'],
  ['anchor-inside','? [ x, &a y ]'],
  ['alias-nested','z: &x first\n? { key: *x }'],
  ['near','? ["'+"x".repeat(74)+'"]'],
  ['plain','? ['+"x".repeat(75)+']'],
  ['comment-before','remark: details # useful\n? [a, b]'],
  ['double','? ["a#b"]'],
  ['wide','? ["'+"猫".repeat(75)+'"]'],
  ['escaped','? ["'+"x".repeat(92)+'"]'],
  ['wrap','? ["'+"🐝".repeat(38)+'"]'],
  ['comment','? [a, # note\n    b]'],
  ['blank','? [a,\n\n    b]'],
  ['comments-pair','? {x: 1, # note\n y: 2}'],
  ['nested-comment','? [[one, # nested\n two], three]'],
  ['empty-line','? [a,\n\n b, c]'],
  ['multiple-anchor','? [&p first, *p, &q second, *q]'],
  ['inside-alias-map','z: &x first\n? {left: *x, right: other}'],
  ['two-long','? ["'+"x".repeat(35)+'", "'+"y".repeat(35)+'"]'],
  ['plane-3','? ["'+"🐝".repeat(60)+'"]']
];
for(const [name,yaml] of cases)f.add(name,"Check metadata.","Local fixture.",yaml+"\n: value\n");
await compareFrontmatter(f, cases.map(([name]) => name));
