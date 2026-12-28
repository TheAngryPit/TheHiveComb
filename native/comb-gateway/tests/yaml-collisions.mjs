import {createFixture} from "./fixture.mjs";
import {compareFrontmatter} from "./compare-frontmatter.mjs";

using f = createFixture();
const probes = [
  ["three", "*z", 'v: &z [a, b]\n? *z\n: a\n"*z": b\n? *z\n: c'],
  ["two", "*z", 'v: &z [a, b]\n? *z\n: a\n"*z": b'],
  ["alias-scalar", "cat", 'v: &z cat\n? *z\n: a\ncat: b\n? *z\n: c'],
  ["alias-first", "cat", 'v: &z cat\n? *z\n: a\ncat: b'],
  ["collection", "[ a, b ]", '? [a, b]\n: a\n"[ a, b ]": b\n? [a, b]\n: c'],
  ["map", "{ a: b }", '? {a: b}\n: a\n? {a: b}\n: c'],
  ["number", "1", '1: a\n"1": b'],
  ["negativezero", "0", '-0: a\n"0": c'],
  ["null-value", "", 'null: a\n"": b'],
  ["boolean", "false", 'false: a\n"false": b'],
  ["nan-value", "NaN", '.nan: a\n.nan: b'],
  ["nested", "*z", 'v: &z [a, b]\nw:\n  ? *z\n  : a\n  "*z": b\n  ? *z\n  : c'],
  ["desc-number", null, 'ref: &field description\n? *field\n: 3'],
  ["desc-empty", null, 'ref: &field description\n? *field\n: ""'],
  ["name-override", null, 'ref: &field name\n? *field\n: other'],
  ["description-override", null, 'ref: &field description\n? *field\n: alternative'],
  ["alias-tight", null, 'v: &z one\n*z: b'],
  ["alias-space", "one", 'v: &z one\n*z : b'],
  ["alias-tight-map", null, 'v: &z one\n? { *z: b }\n: value'],
  ["map-anchored", null, '? {&z one: a, *z : b}\n: value'],
  ["duplicate-string", null, 'cat: a\ncat: b'],
  ["duplicate-number", null, '1: a\n"1": b\n1: c'],
  ["duplicate-zero", null, '0: a\n-0: b'],
  ["duplicate-bool", null, 'TRUE: a\ntrue: b'],
  ["duplicate-alias", null, 'v: &z cat\ncat: a\n? *z\n: b\ncat: c']
];
for (const [name, , yaml] of probes) f.add(name, "Check metadata.", "Local fixture.", yaml + "\n");
const uniqueKeys = Object.fromEntries(probes.filter(([, key]) => key !== null));
await compareFrontmatter(f, probes.map(([name]) => name), {required: Object.keys(uniqueKeys), uniqueKeys});
