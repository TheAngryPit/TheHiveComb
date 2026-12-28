import {createFixture} from "./fixture.mjs";
import {compareFrontmatter} from "./compare-frontmatter.mjs";

using f=createFixture();
const cases=[];
for(let a=0;a<4;a++)for(let b=0;b<4;b++){
 cases.push([`between${a}${b}`,`[a, # one\n${'\n'.repeat(a)} # two\n${'\n'.repeat(b)} b]`]);
 cases.push([`before${a}${b}`,`[\n${'\n'.repeat(a)} # one\n${'\n'.repeat(b)} a, b]`]);
}
for(let a=0;a<4;a++)for(let b=0;b<4;b++){
 cases.push([`betweencomments${a}${b}`,`[a,\n # one\n${'\n'.repeat(a)} # two\n${'\n'.repeat(b)} b]`]);
 cases.push([`headercomments${a}${b}`,`[\n # one\n${'\n'.repeat(a)} # two\n${'\n'.repeat(b)} a, b]`]);
}
for(const [name,yaml] of cases)f.add(name,'Check metadata.','Local fixture.',`? ${yaml}\n: value\n`);
await compareFrontmatter(f, cases.map(([name]) => name));
