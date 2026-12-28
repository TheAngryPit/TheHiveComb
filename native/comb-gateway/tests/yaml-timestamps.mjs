import {createFixture} from './fixture.mjs';
import {compareFrontmatter} from './compare-frontmatter.mjs';
import assert from 'node:assert/strict';

using f = createFixture();
const values = [
  '0000-01-01', '0001-01-01', '0099-12-31', '0100-01-01',
  '1600-02-29', '1700-02-29', '1900-02-29', '2000-02-29', '2100-02-29',
  '1969-12-31T23:59:59Z', '1970-01-01T00:00:00Z', '1970-01-01T00:00:00+00:01',
  '9999-99-99T99:99:99-29:99', '9999-12-31T23:59:59-29:59',
  '0100-00-00T00:00:00+29:59', '2001-00-00', '2001-13-32',
  '2001-01-01T00:00:00.1Z', '2001-01-01T00:00:00.12Z', '2001-01-01T00:00:00.123456Z',
  '2001-01-01 1:2:3 +00:01', '2001-01-01T00:00:00+00:30',
  '2001-01-01T00:00:00-1', '2001-01-01T00:00:00+29:99',
  '2001-01-01T00:00:00+30:00', '2001-01-01T00:00:00.',
  '2001-01-01T00:00:00z', '2001-01-01T00:00:00 ', 'not-a-date',
  '2001-01-01T00:00:59.9999999999999999999Z', '2001-01-01T00:00:99.9999999999999999999Z',
  '1969-12-31T23:59:59.99999999999999Z', '2001-01-01T23:59:09.999999999999999999Z',
  '1970-01-01T00:00:00.999999999999999944488848768742172978818416595458984375Z',
  '1970-01-01T00:00:00.999999999999999944488848768742172978818416595458984374Z',
  '1970-01-01T00:00:00.' + '9'.repeat(1024) + 'Z',
];
for (const year of ['0000','0099','0100','0400','1600','1900','1969','1970','2000','2100','9999'])
  for (const month of ['00','01','02','12','13','99'])
    for (const day of ['00','01','28','29','31','99'])
      values.push(`${year}-${month}-${day}T23:59:59+00:01`);
const names=values.map((value,index)=>{
  const name='timestamp'+index;
  f.add(name, 'Timestamp fixture.', 'Synthetic.', 'date: !!timestamp '+value+'\n');
  return name;
});
const invalid=new Set(['2001-01-01T00:00:00+30:00', '2001-01-01T00:00:00.', '2001-01-01T00:00:00z','not-a-date']);
const required=names.filter((name,i)=>!invalid.has(values[i]));
const result=await compareFrontmatter(f,names,{required});
assert.deepEqual(result,{accepted:names.length-invalid.size,rejected:invalid.size});
