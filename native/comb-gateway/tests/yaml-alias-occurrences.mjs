import {createFixture} from "./fixture.mjs";
import {compareFrontmatter} from "./compare-frontmatter.mjs";

using f=createFixture();
const cases=[
 ['aliasmapkey','z: &x key\n? { *x : z }\n: foo\n'], ['nestaliasmapkey','? [&q a, { *q : val }]\n: value\n'],
 ['taggedtrue','? [!!str true, two]\n: value\n'], ['taggednumber','? [!!str 12, two]\n: value\n'], ['taggednull','? [!!str null, two]\n: value\n'], ['taggedquoted','? [!!str "hi", two]\n: value\n'],
 ['aliassequence','v: &z [a, b]\n? *z\n: value\n'],
 ['aliasmapping','v: &z {a: b}\n? *z\n: value\n'],
 ['aliasinside','v: &z [a, b]\n? [*z, c]\n: value\n'],
 ['scalaralias','v: &z cat\n? [*z, c]\n: value\n'],
 ['scalaraliasroot','v: &z cat\n? *z\n: value\n'],
 ['redefine','v: &z [a, b]\nw: &z [c, d]\n? [*z, e]\n: value\n'],
 ['anchors','? [&a one, *a, &b two, *b]\n: value\n'],
 ['nestedanchor','? [[&a one, *a], x]\n: value\n'],
 ['anchormapvalue','? {a: &z one, b: *z}\n: value\n'],
 ['anchormapkey','? {&z one: a, *z: b}\n: value\n'],
 ['utfanchors','x: "猫"\n? [&z one, # 猫\n *z]\n: value\n'],
 ['collectionanchor','? [&a [one, two], *a]\n: value\n'],
 ['keycollision','v: &z [a, b]\n? *z\n: a\n"*z": b\n'],
 ['duplicated','v: &z [a, b]\n? *z\n: a\n? *z\n: b\n'],
 ['tagged','? [!!str one, two]\n: value\n'],
 ['anchorspaces','? [ &abc-123 foo, *abc-123 ]\n: value\n'],
];
for(const [name,yaml] of cases)f.add(name,'Check metadata.','Local fixture.',yaml);
await compareFrontmatter(f, cases.map(([name]) => name), {required: ["aliassequence", "aliasmapping", "aliasinside", "redefine", "anchors", "utfanchors"]});
