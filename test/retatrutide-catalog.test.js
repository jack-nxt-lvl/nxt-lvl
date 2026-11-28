const test = require('node:test');
const assert = require('node:assert/strict');

const { compounds, categories } = require('../products-data-original.js');

test('excludes both retired Retatrutide strengths while retaining the remaining freeze-dried catalog', () => {
  assert.ok(categories.some(({ id }) => id === 'freeze-dried'));
  assert.ok(compounds.some(({ id, category }) => id === 'bpc157-10' && category === 'freeze-dried'));
  for (const id of ['retatrutide-10', 'retatrutide-20']) {
    assert.equal(compounds.some(product => product.id === id), false, `${id} must not be offered`);
  }
  assert.equal(compounds.some(product => /retatrutide/i.test(product.name)), false);
});
