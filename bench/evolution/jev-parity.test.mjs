import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parity } from '../jev-router/parity.mjs';

const rows = readFileSync(new URL('../jev-router/runs/v4.test.repeat-20261215.responses.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line));

test('V2 requires correct decisions on every target and every abstention', () => {
  assert.equal(parity(rows).v2Pass, true);
  assert.equal(parity(rows.map(row => ({...row,fit:0}))).errors.length, 60);
  const forced = rows.map(row => ({...row,a:rows[0].a,b:rows[0].b,fit:1}));
  assert.equal(parity(forced).errors.filter(e => e.target === null).length, 21);
});

test('reject incomplete, duplicate, mixed and malformed evaluations', () => {
  assert.throws(() => parity(rows.slice(1)));
  for (const change of [{ id:rows[1].id }, {model:'other'}, {fit:1.1}, {a:{}}, {ms:NaN}, {b:{...rows[0].b,extra:0}}]) {
    assert.throws(() => parity([{...rows[0],...change},...rows.slice(1)]));
  }
});
