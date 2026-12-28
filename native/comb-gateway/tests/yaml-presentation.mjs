import {createFixture} from "./fixture.mjs";
import {compareFrontmatter} from "./compare-frontmatter.mjs";

using f=createFixture();
const cases=[
 ['commenttwoblank','[a, # note\n\n\n b]'], ['commentthreeblank','[a, # note\n\n\n\n b]'], ['emptyspacecomment','[a, # \n b]'], ['commenttab','[a, #\t\n b]'], ['commentunicode','[a, # 猫  \n b]'], ['mapfirstblank','{\n\n a: 1, b: 2}'], ['nestedfirstblank','[[\n\n a, b], c]'],
 ['cronly','[a, # note\r b]'], ['crblank','[a,\r\r b]'], ['crfirstblank','[\r\r a, b]'], ['crcommentblank','[a, # note\r\r\r b]'], ['spacesafterhash','[a, #  \n b]'],
 ['deepcomments','[[[a, # note\n b], c], d]'], ['nestedmapseq','[{a: [one, # detail\n two], b: 2}, z]'], ['mapmap','{a: {b: [x, # comment\n y], c: z}, d: 2}'], ['mapcomplex','{[a, b]: one, c: two}'], ['mapcomplexmulti','{[a, # detail\n b]: one, c: two}'], ['mapnestedcomplex','[{[a, b]: one}, c]'],
 ['firstnewline','[\n a, b]'], ['firstblank','[\n\n a, b]'], ['firstmany','[\n\n\n a, b]'],
 ['lastnewline','[a, b\n]'], ['lastblank','[a, b\n\n]'], ['manyblank','[a,\n\n\n\n b]'],
 ['leadingcomment','[\n # before\n a, b]'], ['middlecomment','[a,\n # before\n b]'],
 ['twocomments','[a, # one\n # two\n b]'], ['lastcomment','[a, b # last\n]'],
 ['trailingcomma','[a, b,\n]'], ['commentblank','[a, # note\n\n b]'],
 ['nospcomment','[a, #note\n b]'], ['emptycomment','[a, #\n b]'],
 ['spacecomment','[a, # note  \n b]'], ['plainnewline','[a,\n b]'],
 ['nestedplain','[[a,\n b], c]'], ['nestedblank','[[a,\n\n b], c]'],
 ['unicodecomment','[猫, # é 🐝\n 犬]'], ['multiplecomments','[a, # 1\n b, # 2\n c]'],
 ['anchoraliascomment','[&a foo, # note\n *a]'], ['mapblank','{a: 1,\n\n b: 2}'],
 ['mapcomments','{a: 1, # note\n b: 2}'], ['mapkeycomment','{a: # note\n 1, b: 2}'],
 ['mapvalueflow','{a: [one, # detail\n two], b: 2}'],
 ['newlinecomma','[a\n, b]'], ['commentcomma','[a # note\n, b]'],
 ['squotecomment',"['hi', # note\n 'there']"], ['crlf','[a, # note\r\n b]'],
 ['quotedhash','["#thing", # note\n b]'], ['emptysequence','[\n # note\n]'],
];
for(const [name,yaml] of cases)f.add(name,'Check metadata.','Local fixture.',`? ${yaml}\n: value\n`);
await compareFrontmatter(f, cases.map(([name]) => name), {required: ["firstblank", "commenttwoblank", "mapcomplex", "deepcomments", "mapvalueflow"]});
