import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { train } from './tiny.mjs';

test('ranks translated distinguishing terms among neighboring skills', () => {
  const model = train([
    ['invoice-review', 'Review invoice matching and exceptions'],
    ['invoice-payment', 'Review invoice payment and settlement'],
    ['shipment-check', 'Check shipment temperature'],
  ], [
    ['invoice', 'fatura'],
    ['matching', 'conciliação'],
    ['payment', 'pagamento'],
    ['shipment', 'remessa'],
  ]);
  assert.equal(model.rank('conciliação de fatura')[0], 'invoice-review');
  assert.equal(model.rank('pagamento de fatura')[0], 'invoice-payment');
  assert.equal(model.rank('remessa')[0], 'shipment-check');
  assert.deepEqual(model.rank('unknown'), []);
  assert.ok(model.bytes > 0);
});

test('handles empty input and phrase boundaries', () => {
  const model = train([['cat', 'small animal'], ['catalog', 'reference list']], [['cat', 'gato']]);
  assert.equal(model.rank('gato')[0], 'cat');
  assert.deepEqual(train([], []).rank('anything'), []);
});
