import {createFixture} from "./fixture.mjs";
import {compareFrontmatter} from "./compare-frontmatter.mjs";

using f=createFixture();
const cases=[
 ['nested','{[a, # note\n b]: one, c: two}'],
 ['plain','{[a,\n b]: one, c: two}'],
 ['hashquote','{["x#y", # note\n z]: one, c: two}'],
 ['singlequote',"{['it''s', # note\n z]: one, c: two}"],
 ['deep','{[[a, # note\n b], c]: one, d: two}'],
 ['two','{[a, # first\n b]: one, [c, # second\n d]: two}'],
 ['after','{first: one, [a, # note\n b]: two}'],
 ['cycle','{[&x [*x], # note\n b]: one}'],
 ['undefined','{[*missing, # note\n b]: one}'],
 ['badcomma','{[a\n, b]: one}'],
];
for(const [name,yaml] of cases)f.add(name,'Check metadata.','Local fixture.',`? ${yaml}\n: value\n`);
await compareFrontmatter(f, cases.map(([name]) => name), {required: ["nested", "plain", "hashquote", "singlequote", "deep", "two", "after"], rejectCycles: ["cycle"]});
