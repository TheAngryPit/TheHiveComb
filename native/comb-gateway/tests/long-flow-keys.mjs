import {createFixture} from "./fixture.mjs";
import {compareFrontmatter} from "./compare-frontmatter.mjs";

using f=createFixture();
const cases=[];
for (const [prefix,char] of [['ascii','x'],['cjk','猫'],['astral','🐝'],['punct','-'],['accent','é']]) {
  for(let n=30;n<=150;n++) {
    const name=prefix+n;
    cases.push(name);
    f.add(name,'Check metadata.','Local fixture.',`? ["${char.repeat(n)}"]\n: value\n`);
  }
}
for(let n=1;n<=90;n++) {
  const name=`pair${n}`;cases.push(name);
  f.add(name,'Check metadata.','Local fixture.',`? ["${'x'.repeat(n)}", "${'y'.repeat(90-n)}"]\n: value\n`);
}
for(let n=1;n<=60;n++) {
  const name=`nested${n}`;cases.push(name);
  f.add(name,'Check metadata.','Local fixture.',`? [["${'x'.repeat(n)}", b], "${'y'.repeat(65-n)}"]\n: value\n`);
}
for(let n=1;n<=100;n++) {
  const name=`mixed${n}`;cases.push(name);
  f.add(name,'Check metadata.','Local fixture.',`? ["${'x🐝猫'.repeat(n)}"]\n: value\n`);
}
for(let n=60;n<=90;n++) {
  const name=`nestwidth${n}`;cases.push(name);
  f.add(name,'Check metadata.','Local fixture.',`? [[${'x'.repeat(n)}], q]\n: value\n`);
}
{
  const name='markersource';cases.push(name);
  const occupied=Array.from({length:12},(_,i)=>String.fromCodePoint(0x30000+i)).join('');
  f.add(name,'Check metadata.','Local fixture.',`v: "${occupied}"\n? ["${'x🐝猫'.repeat(60)}"]\n: value\n`);
}
{
  const name='markerescaped';cases.push(name);
  const escaped=Array.from({length:12},(_,i)=>'\\U'+(0x30000+i).toString(16).padStart(8,'0')).join('');
  f.add(name,'Check metadata.','Local fixture.',`v: "${escaped}"\n? ["${'x🐝猫'.repeat(60)}"]\n: value\n`);
}
await compareFrontmatter(f, cases);
